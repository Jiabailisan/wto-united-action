/**
 * United Action line-up server side.
 *
 * The client data only adds a country_un branch to shop.blk plus its name and flag; no new unit
 * exists. The line-up is built in the web panel, which fills the current player's country_un crew
 * slots with vehicles that player owns (apps/server checks "slot exists" and "vehicle owned").
 */
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRANCH_ORDER, branchOfClass } from '../shared/vehicle-classes.mjs';

/** Default line-up size; united-action.config.json can raise it (1..MAX_UN_SLOTS). */
const DEFAULT_UN_SLOTS = 10;
const MAX_UN_SLOTS = 100;
const COUNTRY = 'country_un';
const CONFIG_FILE = 'united-action.config.json';

interface BlkValue { readonly type?: string; readonly value?: unknown }
interface BlkParam { name: string; value: BlkValue }
interface Blk { name: string; params: BlkParam[]; blocks: Blk[] }
interface VehicleInfo {
  readonly name: string;
  readonly rank: number;
  readonly br?: number;
  readonly unitClass: string;
  readonly country: string;
  readonly branch: string;
}

interface PlayerStorage { read<T>(): T | undefined; write(value: unknown): void }

/**
 * The static datasets a server mod sees before the domain catalogues are built. `get`/`set` are
 * the documented escape hatch and read/write the one map the server keeps, so a later `get` sees
 * a dataset that another mod replaced through `set`.
 */
interface DatasetsView {
  readonly vehicles: readonly unknown[];
  get?(datasetId: string): unknown;
  set?(datasetId: string, value: unknown): void;
}

/** One HTTP request as the mod API hands it over; header names are lowercase, values may repeat. */
interface HttpRequest {
  readonly method: string;
  readonly path: string;
  readonly query: Record<string, string>;
  readonly headers?: Readonly<Record<string, string | string[] | undefined>>;
  readonly body?: Uint8Array | string;
}

interface ModContext {
  readonly modDir: string;
  readonly logger: { info(message: string): void; warn(message: string): void };
  readonly storage: {
    forPlayer(userId: string): PlayerStorage;
    shared?(): PlayerStorage;
  };
  readonly hooks: {
    onDatasetsLoaded(fn: (datasets: DatasetsView) => void): void;
    /** Runs after every mod's dataset edits, before the port opens; absent on older runtimes. */
    onCataloguesReady?(fn: () => void): void;
    readonly profile: { onRefresh(fn: (profile: Blk, userId: string) => void): void };
  };
  readonly routes: {
    readonly http: {
      register(subPath: string, fn: (request: HttpRequest) => { status?: number; contentType?: string; headers?: Record<string, string>; body: string | Uint8Array }): void;
    };
  };
}

export default {
  setup(ctx: ModContext) {
    let UN_SLOTS = DEFAULT_UN_SLOTS;
    const sharedStore = ctx.storage.shared?.();
    const storedSlots = sharedStore?.read<{ slots?: unknown }>()?.slots;
    const fileSlots = readJson<{ slots?: unknown }>(ctx, CONFIG_FILE)?.slots;
    const configured = storedSlots ?? fileSlots;
    const configLocation = sharedStore ? 'mods-data' : CONFIG_FILE;
    if (typeof configured === 'number' && Number.isFinite(configured)) {
      UN_SLOTS = Math.min(MAX_UN_SLOTS, Math.max(1, Math.trunc(configured)));
      ctx.logger.info('united-action: line-up slots = ' + UN_SLOTS + ' (' + configLocation + ')');
    }
    const ownedByUser = new Map<string, Set<string>>();
    const lineups = new Map<string, (string | null)[]>();
    let activeUserId: string | null = null;
    let datasetsView: DatasetsView | undefined;
    let catalogue: VehicleInfo[] = [];
    let known = new Set<string>();
    // The part of the catalogue this branch can hold: only the units that belong to one of the
    // five pages in BRANCH_ORDER. Everything else (the client's exp_human / exp_transport, whose
    // firearms / transport pages exist only when another mod adds them) is 'other' and has no slot
    // in a country_un crew, so the panel must not offer it and a save must not accept it.
    let selectable: VehicleInfo[] = [];
    let selectableNames = new Set<string>();
    // The dataset array the catalogue was built from, plus its length: another mod replacing the
    // catalogue (datasets.set) or adding to it (datasets.vehicles.push) changes one of the two.
    let catalogueSource: readonly unknown[] | undefined;
    let catalogueSourceLength = -1;
    const labels = readJson<Record<string, { zh?: string; en?: string }>>(ctx, 'assets/names.json') ?? {};
    const panelHtml = readText(ctx, 'server/panel.html') ?? '<!doctype html><meta charset="utf-8"><h1>panel.html missing</h1>';
    const iconCache = new Map<string, { contentType: string; body: Uint8Array }>();

    const owned = (userId: string): Set<string> => ownedByUser.get(userId) ?? new Set<string>();

    /**
     * The player's line-up, loaded from that player's own storage on first use. Entries are aligned
     * with the crew slots: null keeps a slot empty instead of letting later vehicles move down, so a
     * vehicle never changes the crew (and the trained skills) it belongs to.
     */
    const lineupOf = (userId: string): (string | null)[] => {
      const cached = lineups.get(userId);
      if (cached) return cached;
      const stored = ctx.storage.forPlayer(userId).read<{ vehicles?: unknown[] }>()?.vehicles ?? [];
      const fresh = normalizeLineup(stored);
      lineups.set(userId, fresh);
      return fresh;
    };
    const storageOf = (userId: string) => ctx.storage.forPlayer(userId);

    /**
     * Rebuild the catalogue from the dataset as it is now.
     *
     * onDatasetsLoaded is a one-time snapshot, but `datasets.set('vehicle-catalogue', ...)` is the
     * documented way for another mod to replace the whole list. Validating against the stale copy
     * would then treat its vehicles as unknown and clear crew slots that are perfectly legal, so
     * every use re-reads the live dataset and only rebuilds when the array or its length changed.
     */
    const syncCatalogue = (force = false): void => {
      const source = readVehicleDataset(datasetsView);
      if (!force && source === catalogueSource && source.length === catalogueSourceLength) return;
      catalogueSource = source;
      catalogueSourceLength = source.length;
      catalogue = normaliseCatalogue(source);
      known = new Set(catalogue.map((vehicle) => vehicle.name));
      selectable = catalogue.filter((vehicle) => BRANCH_ORDER.includes(vehicle.branch));
      selectableNames = new Set(selectable.map((vehicle) => vehicle.name));
    };

    ctx.hooks.onDatasetsLoaded((datasets) => {
      datasetsView = datasets;
      syncCatalogue();
      ctx.logger.info('united-action: ' + catalogue.length + ' vehicles available');
    });
    // Runs after every mod's dataset edits, so a catalogue replaced or mutated in place by another
    // mod's onDatasetsLoaded is rebuilt before the port opens.
    ctx.hooks.onCataloguesReady?.(() => {
      iconCache.clear();
      syncCatalogue(true);
      ctx.logger.info('united-action: ' + catalogue.length + ' vehicles available');
    });

    ctx.hooks.profile.onRefresh((profile, userId) => {
      activeUserId = userId;
      syncCatalogue();
      trimCrewSlots(profile, UN_SLOTS);
      const crews = ensureCrewSlots(profile, UN_SLOTS);
      const hangar = new Set((findBlock(profile, 'hangar')?.blocks ?? []).map((block) => block.name));
      ownedByUser.set(userId, hangar);

      // A slot may never hold a vehicle this player does not own, nor may two country_un crews
      // hold the same vehicle simultaneously.
      const seenActive = new Set<string>();
      for (const crew of crews) {
        const vehicle = crewVehicleOf(crew);
        if (!vehicle) continue;
        if (!hangar.has(vehicle) || !known.has(vehicle) || seenActive.has(vehicle)) {
          clearSlot(crew);
        } else {
          seenActive.add(vehicle);
        }
      }

      const stored = lineupOf(userId);
      const pending = storageOf(userId).read<{ pending?: unknown }>()?.pending === true;
      if (pending) {
        // The panel just saved: push its line-up into the crews. Re-check ownership, branch
        // eligibility, slot cap and uniqueness in case the saved data changed or shrank.
        const seenPending = new Set<string>();
        const checked = trimHoles(
          stored.slice(0, UN_SLOTS).map((name) => {
            if (!name || !hangar.has(name) || !selectableNames.has(name) || seenPending.has(name)) {
              return null;
            }
            seenPending.add(name);
            return name;
          }),
        );
        applyLineup(crews, checked);
        lineups.set(userId, checked);
        storageOf(userId).write({ vehicles: checked, pending: false });
        return;
      }

      // Otherwise the game is the source of truth: applying a slotbar preset, moving a vehicle by
      // hand or clearing a slot has to be adopted, not overwritten, or the client asserts that the
      // crew units were not changed.
      const adopted = trimHoles(crews.map((crew) => crewVehicleOf(crew) ?? null));
      if (JSON.stringify(adopted) !== JSON.stringify(stored)) {
        lineups.set(userId, adopted);
        storageOf(userId).write({ vehicles: adopted, pending: false });
      }
    });

    ctx.routes.http.register('/panel', () => ({ status: 200, contentType: 'text/html; charset=utf-8', body: panelHtml }));
    ctx.routes.http.register('/flag.svg', () => {
      const svg = readText(ctx, join('assets', 'flag-source.svg'));
      return svg
        ? { status: 200, contentType: 'image/svg+xml; charset=utf-8', body: svg }
        : { status: 404, contentType: 'text/plain; charset=utf-8', body: 'no flag' };
    });
    ctx.routes.http.register('/api/countries', () => json(200, readJson(ctx, join('assets', 'countries.json')) ?? {}));
    ctx.routes.http.register('/api/names', () => json(200, labels));
    ctx.routes.http.register('/icon/*', (request) => {
      const raw = request.path.slice(request.path.lastIndexOf('/') + 1);
      const name = raw.replace(/[^a-zA-Z0-9_.-]/g, '').toLowerCase();
      if (!name) return { status: 404, contentType: 'text/plain; charset=utf-8', body: 'no icon' };
      const cached = iconCache.get(name);
      if (cached) {
        return {
          status: 200,
          contentType: cached.contentType,
          headers: { 'cache-control': 'public, max-age=86400' },
          body: cached.body,
        };
      }
      // The client may ask without an extension: look the file up with each supported one.
      const candidates = /\.(svg|avif|png)$/.test(name) ? [name] : [name + '.svg', name + '.avif', name + '.png'];
      for (const candidate of candidates) {
        const bytes = readBinary(ctx, join('assets', 'icons', candidate));
        if (bytes) {
          const contentType = contentTypeOf(candidate);
          if (iconCache.size < 4500) iconCache.set(name, { contentType, body: bytes });
          return {
            status: 200,
            contentType,
            headers: { 'cache-control': 'public, max-age=86400' },
            body: bytes,
          };
        }
      }
      return { status: 404, contentType: 'text/plain; charset=utf-8', body: 'no icon' };
    });
    ctx.routes.http.register('/api/vehicles', (request) => {
      syncCatalogue();
      // Must use the same account as /api/lineup: a panel bound to A must not see B's hangar.
      const requested = request.query.player ?? '';
      const player = requested !== '' ? requested : activeUserId;
      const hangar = player && ownedByUser.has(player) ? owned(player) : new Set<string>();
      let maxRank = 0;
      const countrySet = new Set<string>();
      for (const vehicle of selectable) {
        if (vehicle.rank > maxRank) maxRank = vehicle.rank;
        if (vehicle.country) countrySet.add(vehicle.country);
      }
      return json(200, {
        slots: UN_SLOTS,
        player,
        ready: player !== null && ownedByUser.has(player) && known.size > 0,
        maxRank,
        countries: [...countrySet].sort(),
        vehicles: selectable.map((vehicle) => ({ ...vehicle, owned: hangar.has(vehicle.name) })),
      });
    });
    ctx.routes.http.register('/api/session', () => json(200, {
      player: activeUserId,
      players: [...ownedByUser.keys()],
    }));
    ctx.routes.http.register('/api/config', (request) => {
      if (request.method === 'GET') {
        return json(200, { slots: UN_SLOTS, min: 1, max: MAX_UN_SLOTS, storage: sharedStore ? 'mods-data' : 'mod-dir' });
      }
      if (request.method !== 'POST') return json(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
      if (!fromLocalPanel(request)) return json(403, { ok: false, error: 'FORBIDDEN_ORIGIN' });
      const body = readBody(request);
      if (body === undefined) return json(400, { ok: false, error: 'BAD_JSON' });
      const wanted = (body as { slots?: unknown })?.slots;
      if (typeof wanted !== 'number' || !Number.isFinite(wanted)) return json(400, { ok: false, error: 'BAD_REQUEST' });
      const next = Math.min(MAX_UN_SLOTS, Math.max(1, Math.trunc(wanted)));
      // Persist before adopting the value so a write failure leaves the panel and crews consistent.
      // Newer runtimes expose ctx.storage.shared() backed by <dataFolder>/mods-data/<modId>.json.
      try {
        if (sharedStore) {
          sharedStore.write({ slots: next });
        } else {
          writeJsonAtomic(join(ctx.modDir, CONFIG_FILE), { slots: next });
        }
      } catch (error) {
        ctx.logger.warn('united-action: cannot save ' + configLocation + ': ' + describeError(error));
        return json(500, { ok: false, error: 'WRITE_FAILED', slots: UN_SLOTS });
      }
      UN_SLOTS = next;
      ctx.logger.info('united-action: line-up slots set to ' + UN_SLOTS + ' (' + configLocation + ')');
      return json(200, { ok: true, slots: UN_SLOTS, storage: sharedStore ? 'mods-data' : 'mod-dir' });
    });
    ctx.routes.http.register('/api/lineup', (request) => {
      syncCatalogue();
      if (request.method !== 'GET' && request.method !== 'POST') {
        return json(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
      }
      // Checked before anything else: a save from another page must not even learn who is loaded.
      if (request.method !== 'GET' && !fromLocalPanel(request)) {
        return json(403, { ok: false, error: 'FORBIDDEN_ORIGIN' });
      }
      if (!known.size) return json(409, { ok: false, error: 'NO_CATALOGUE' });
      // The panel names the account it was opened for: the player whose profile the server read
      // last may be someone else (another local account entering the hangar in between).
      const requested = request.query.player ?? '';
      const player = requested !== '' ? requested : activeUserId;
      if (!player || !ownedByUser.has(player)) return json(409, { ok: false, error: 'NO_PROFILE' });
      if (request.method === 'GET') return json(200, { slots: UN_SLOTS, player, vehicles: lineupOf(player) });
      const body = readBody(request);
      if (body === undefined) return json(400, { ok: false, error: 'BAD_JSON' });
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return json(400, { ok: false, error: 'BAD_REQUEST' });
      }
      const list = (body as { vehicles?: unknown }).vehicles;
      if (!Array.isArray(list)) return json(400, { ok: false, error: 'BAD_REQUEST' });
      const hangar = owned(player);
      // null keeps a slot empty: the panel sends it so a vehicle above never shifts down a crew.
      // Duplicates and units the branch has no page for are dropped to null.
      const seen = new Set<string>();
      const removed: string[] = [];
      const accepted: (string | null)[] = trimHoles(
        list.slice(0, UN_SLOTS).map((name) => {
          if (typeof name !== 'string' || name === '') return null;
          if (!selectableNames.has(name) || !hangar.has(name) || seen.has(name)) {
            removed.push(name);
            return null;
          }
          seen.add(name);
          return name;
        }),
      );
      if (list.length > UN_SLOTS) {
        for (const name of list.slice(UN_SLOTS)) {
          if (typeof name === 'string' && name !== '') removed.push(name);
        }
      }
      // Persist before updating the in-memory cache so a failed write keeps them consistent.
      try {
        ctx.storage.forPlayer(player).write({ vehicles: accepted, pending: true });
      } catch (error) {
        ctx.logger.warn('united-action: cannot save line-up for ' + player + ': ' + describeError(error));
        return json(500, { ok: false, error: 'WRITE_FAILED' });
      }
      lineups.set(player, accepted);
      return json(200, { ok: true, player, vehicles: accepted, removed });
    });
    ctx.routes.http.register('/status', () => {
      syncCatalogue();
      return json(200, {
        slots: UN_SLOTS,
        player: activeUserId,
        lineup: activeUserId ? lineupOf(activeUserId) : [],
        catalogue: catalogue.length,
        owned: activeUserId ? owned(activeUserId).size : 0,
      });
    });
  },
};

function json(status: number, value: unknown) {
  return { status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(value) };
}

/**
 * Write a JSON file through a temporary file in the same folder and rename it over the target.
 *
 * A plain writeFileSync leaves a truncated file behind when the format run fills the disk or the
 * process dies mid-write, and this file is the only record of the configured line-up size. With
 * rename the swap is atomic, and a folder that cannot be written throws before anything exists;
 * the temp file is removed again when the rename itself fails.
 */
function writeJsonAtomic(path: string, value: unknown): void {
  const temp = path + '.' + process.pid + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
    renameSync(temp, path);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // The temp file was never created: nothing to clean up.
    }
    throw error;
  }
}

/** The message of an unknown thrown value, for a log line that stays readable. */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function contentTypeOf(name: string): string {
  if (name.endsWith('.avif')) return 'image/avif';
  if (name.endsWith('.png')) return 'image/png';
  return 'image/svg+xml; charset=utf-8';
}

function readBinary(ctx: ModContext, relative: string): Uint8Array | undefined {
  try {
    return readFileSync(join(ctx.modDir, relative));
  } catch {
    return undefined;
  }
}

function readText(ctx: ModContext, relative: string): string | undefined {
  try {
    return readFileSync(join(ctx.modDir, relative), 'utf8');
  } catch {
    return undefined;
  }
}

function readJson<T>(ctx: ModContext, relative: string): T | undefined {
  const text = readText(ctx, relative);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/** The vehicle catalogue the server holds right now: the live dataset, else the hook's own view. */
function readVehicleDataset(view: DatasetsView | undefined): readonly unknown[] {
  const live = view?.get?.('vehicle-catalogue');
  if (Array.isArray(live)) return live;
  const fallback = view?.vehicles;
  return Array.isArray(fallback) ? fallback : [];
}

/**
 * The catalogue entries this mod can use, in the shape the panel needs. Entries without a name, or
 * with fields of an unexpected type, are dropped instead of being coerced: a half-read entry would
 * show up as a nameless card.
 */
function brFromEconomicRank(mrank: number): number {
  const step = Math.max(0, Math.trunc(mrank));
  const rem = step % 3;
  return 1 + Math.floor(step / 3) + (rem === 0 ? 0 : rem === 1 ? 0.3 : 0.7);
}

function normaliseCatalogue(source: readonly unknown[]): VehicleInfo[] {
  const vehicles: VehicleInfo[] = [];
  for (const entry of source) {
    if (entry === null || typeof entry !== 'object') continue;
    const vehicle = entry as {
      readonly name?: unknown;
      readonly rank?: unknown;
      readonly unitClass?: unknown;
      readonly country?: unknown;
      readonly economicRankHistorical?: unknown;
      readonly economicRank?: unknown;
      readonly br?: unknown;
    };
    if (typeof vehicle.name !== 'string' || vehicle.name === '') continue;
    const unitClass = typeof vehicle.unitClass === 'string' ? vehicle.unitClass : '';
    const mrank = typeof vehicle.economicRankHistorical === 'number' && Number.isFinite(vehicle.economicRankHistorical)
      ? vehicle.economicRankHistorical
      : (typeof vehicle.economicRank === 'number' && Number.isFinite(vehicle.economicRank) ? vehicle.economicRank : undefined);
    const br = typeof vehicle.br === 'number' && Number.isFinite(vehicle.br)
      ? Math.round(vehicle.br * 10) / 10
      : (mrank !== undefined ? Math.round(brFromEconomicRank(mrank) * 10) / 10 : undefined);
    vehicles.push({
      name: vehicle.name,
      rank: typeof vehicle.rank === 'number' ? vehicle.rank : 0,
      ...(br !== undefined ? { br } : {}),
      unitClass,
      country: typeof vehicle.country === 'string' ? vehicle.country : '',
      branch: branchOfClass(unitClass),
    });
  }
  return vehicles;
}

function findBlock(root: Blk, name: string): Blk | undefined {
  return root.blocks.find((block) => block.name === name);
}

function ensureBlock(root: Blk, name: string): Blk {
  const existing = findBlock(root, name);
  if (existing) return existing;
  const created: Blk = { name, params: [], blocks: [] };
  root.blocks.push(created);
  return created;
}

function crewCountry(crew: Blk): string {
  const param = crew.params.find((entry) => entry.name === 'country');
  return param && param.value.type === 'string' ? String(param.value.value ?? '') : '';
}

/** Highest crew id across active and archived crews, so new ids never collide. */
function nextCrewId(profile: Blk): number {
  let max = -1;
  for (const group of ['crews', 'wtoClosedCrews']) {
    for (const crew of findBlock(profile, group)?.blocks ?? []) {
      const id = Number(/^c(\d+)$/.exec(crew.name)?.[1] ?? -1);
      if (id > max) max = id;
    }
  }
  return max + 1;
}

/** Line-up shrank: park the surplus slots in wtoClosedCrews so their history is not deleted. */
function trimCrewSlots(profile: Blk, slots: number): void {
  const crews = findBlock(profile, 'crews');
  if (!crews) return;
  const united = unitedCrews(profile);
  const extra = united.slice(slots);
  if (extra.length === 0) return;
  const closed = ensureBlock(profile, 'wtoClosedCrews');
  for (const crew of extra) {
    crews.blocks = crews.blocks.filter((block) => block !== crew);
    if (!closed.blocks.some((block) => block.name === crew.name)) closed.blocks.push(crew);
  }
}

/** The branch's crew slots, created up to the configured line-up size. */
function ensureCrewSlots(profile: Blk, slots: number): Blk[] {
  const crews = ensureBlock(profile, 'crews');
  let next = nextCrewId(profile);
  let united = unitedCrews(profile);

  // Growing again after a shrink: reopen the slots that were parked in wtoClosedCrews, so the crew
  // id, its skills and its training history survive instead of becoming a fresh empty crew.
  const closed = findBlock(profile, 'wtoClosedCrews');
  if (closed) {
    const activeVehicles = new Set(united.map(crewVehicleOf).filter((v): v is string => v !== undefined));
    const archived = closed.blocks
      .filter((crew) => /^c\d+$/.test(crew.name) && crewCountry(crew) === COUNTRY)
      .sort((a, b) => Number(a.name.slice(1)) - Number(b.name.slice(1)));
    while (united.length < slots && archived.length > 0) {
      const crew = archived.shift()!;
      const vehicle = crewVehicleOf(crew);
      if (vehicle && activeVehicles.has(vehicle)) clearSlot(crew);
      else if (vehicle) activeVehicles.add(vehicle);
      closed.blocks = closed.blocks.filter((block) => block !== crew);
      crews.blocks.push(crew);
      united = [...united, crew];
    }
  }

  while (united.length < slots) {
    const crew: Blk = {
      name: 'c' + next,
      params: [{ name: 'country', value: { type: 'string', value: COUNTRY } }],
      blocks: [{ name: 'aircrafts', params: [], blocks: [] }],
    };
    crews.blocks.push(crew);
    united = [...united, crew];
    next += 1;
  }
  // Keep the profile itself in id order too: restore-from-archive must not leave a small id after
  // a larger one, or slot N would differ between the panel and the client.
  const ordered = united.sort(byCrewId);
  const positions: number[] = [];
  crews.blocks.forEach((block, index) => { if (ordered.includes(block)) positions.push(index); });
  positions.forEach((position, index) => { crews.blocks[position] = ordered[index]; });
  return ordered.slice(0, slots);
}

/**
 * The branch's crews ordered the way the client shows them: by numeric crew id. Restoring an
 * archived crew must not be "appended to the end", or slot N in the panel would point at a
 * different crew than slot N in the game.
 */
function unitedCrews(profile: Blk): Blk[] {
  const crews = findBlock(profile, 'crews');
  if (!crews) return [];
  return crews.blocks
    .filter((crew) => /^c\d+$/.test(crew.name) && crewCountry(crew) === COUNTRY)
    .sort(byCrewId);
}

const byCrewId = (a: Blk, b: Blk): number => Number(a.name.slice(1)) - Number(b.name.slice(1));

/**
 * Whether a request may change this mod's state: it has to come from the panel itself.
 *
 * The panel is served by this server (README: http://127.0.0.1:<port>/mods/<id>/panel, and the
 * launcher opens the same address through {{LOCAL_ENDPOINT}}), so its page is a local origin and a
 * same-origin fetch carries the Host it was served from. The stock winforms/web-ui services in
 * WT-Offline use the same rule (apps/server/src/accounts/registration-service.ts accepts only
 * localhost/127.0.0.1 and requires the Origin to match the Host), and the mod HTTP router already
 * drops requests that arrive with a foreign host segment. This check is what makes the panel's
 * write APIs unusable from any other page on this machine.
 *
 * A request without an Origin header is still accepted when its Host is local: curl and some
 * embedded engines omit Origin, and such a client cannot be a web page in another tab.
 */
function fromLocalPanel(request: HttpRequest): boolean {
  const host = headerValue(request.headers, 'host');
  if (host === undefined || !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return false;
  const origin = headerValue(request.headers, 'origin');
  if (origin === undefined) return true;
  return origin.toLowerCase() === 'http://' + host.toLowerCase();
}

/** One header of a request, matched case-insensitively; the first value when it repeats. */
function headerValue(headers: HttpRequest['headers'], name: string): string | undefined {
  if (headers === undefined || headers === null) return undefined;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue;
    const first = Array.isArray(value) ? value[0] : value;
    return typeof first === 'string' ? first.trim() : undefined;
  }
  return undefined;
}

/** Parse a JSON request body; undefined means it was not valid JSON. */
function readBody(request: { body?: Uint8Array | string }): unknown {
  const raw = typeof request.body === 'string'
    ? request.body
    : Buffer.from(request.body ?? new Uint8Array()).toString('utf8');
  try { return JSON.parse(raw || '{}'); } catch { return undefined; }
}

/** Accept only real vehicle names; anything else keeps the slot empty (null). */
function normalizeLineup(stored: readonly unknown[]): (string | null)[] {
  return trimHoles(stored.map((name) => (typeof name === 'string' && name !== '' ? name : null)));
}

/** Drop trailing empty slots; holes in the middle stay so crew indices keep their meaning. */
function trimHoles(list: readonly (string | null)[]): (string | null)[] {
  let end = list.length;
  while (end > 0 && list[end - 1] === null) end -= 1;
  return list.slice(0, end);
}

/** Write a positional line-up into the crews: null empties the slot, a name fills it. */
function applyLineup(crews: readonly Blk[], lineup: readonly (string | null)[]): void {
  for (let i = 0; i < crews.length; i += 1) {
    const name = lineup[i];
    if (name === undefined || name === null) clearSlot(crews[i]);
    else putVehicle(crews[i], name);
  }
}

/** The vehicle currently sitting in a crew slot, if any. */
function crewVehicleOf(crew: Blk): string | undefined {
  const aircrafts = crew.blocks.find((block) => block.name === 'aircrafts');
  const current = aircrafts?.params.find((param) => param.name === 'current');
  // BlkValue.value is unknown here: only a 'string' value is a vehicle name, and the extra typeof
  // also keeps the return type honest for a malformed profile.
  const value = current?.value.value;
  return current?.value.type === 'string' && typeof value === 'string' && value !== '' ? value : undefined;
}

function clearSlot(crew: Blk): void {
  const aircrafts = crew.blocks.find((block) => block.name === 'aircrafts');
  if (aircrafts) aircrafts.params = aircrafts.params.filter((param) => param.name !== 'current');
}

/** Slot contents = the vehicle; training history is append-only and never cleared. */
function putVehicle(crew: Blk, vehicle: string): void {
  const aircrafts = ensureBlock(crew, 'aircrafts');
  const current = aircrafts.params.find((param) => param.name === 'current');
  const isCurrent = current?.value.type === 'string' && current.value.value === vehicle;
  const isTrained = aircrafts.params.some((param) => param.name === 'trained' && param.value.type === 'string' && param.value.value === vehicle);
  if (isCurrent && isTrained) return;
  aircrafts.params = aircrafts.params.filter((param) => param.name !== 'current');
  if (!isTrained) aircrafts.params.push({ name: 'trained', value: { type: 'string', value: vehicle } });
  aircrafts.params.push({ name: 'current', value: { type: 'string', value: vehicle } });
}

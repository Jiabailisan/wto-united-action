/**
 * United Action line-up server side.
 *
 * The client data only adds a country_un branch to shop.blk plus its name and flag; no new unit
 * exists. The line-up is built in the web panel, which fills the current player's country_un crew
 * slots with vehicles that player owns (apps/server checks "slot exists" and "vehicle owned").
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { branchOfClass } from '../shared/vehicle-classes.mjs';

/** Default line-up size; united-action.config.json can raise it (1..MAX_UN_SLOTS). */
const DEFAULT_UN_SLOTS = 10;
const MAX_UN_SLOTS = 100;
const COUNTRY = 'country_un';

interface BlkValue { readonly type?: string; readonly value?: unknown }
interface BlkParam { name: string; value: BlkValue }
interface Blk { name: string; params: BlkParam[]; blocks: Blk[] }
interface VehicleInfo { readonly name: string; readonly rank: number; readonly unitClass: string; readonly country: string; readonly branch: string }

interface PlayerStorage { read<T>(): T | undefined; write(value: unknown): void }

interface ModContext {
  readonly modDir: string;
  readonly logger: { info(message: string): void; warn(message: string): void };
  readonly storage: { forPlayer(userId: string): PlayerStorage };
  readonly hooks: {
    onDatasetsLoaded(fn: (datasets: { readonly vehicles: readonly VehicleInfo[] }) => void): void;
    readonly profile: { onRefresh(fn: (profile: Blk, userId: string) => void): void };
  };
  readonly routes: {
    readonly http: {
      register(subPath: string, fn: (request: {
        method: string;
        path: string;
        query: Record<string, string>;
        body?: Uint8Array | string;
      }) => { status?: number; contentType?: string; body: string | Uint8Array }): void;
    };
  };
}

export default {
  setup(ctx: ModContext) {
    let UN_SLOTS = DEFAULT_UN_SLOTS;
    const configured = readJson<{ slots?: unknown }>(ctx, 'united-action.config.json')?.slots;
    if (typeof configured === 'number' && Number.isFinite(configured)) {
      UN_SLOTS = Math.min(MAX_UN_SLOTS, Math.max(1, Math.trunc(configured)));
      ctx.logger.info('united-action: line-up slots = ' + UN_SLOTS);
    }
    const known = new Set<string>();
    const pendingApply = new Set<string>();
    const ownedByUser = new Map<string, Set<string>>();
    const lineups = new Map<string, string[]>();
    let catalogue: VehicleInfo[] = [];
    let activeUserId: string | null = null;
    const labels = readJson<Record<string, { zh?: string; en?: string }>>(ctx, 'assets/names.json') ?? {};
    const panelHtml = readText(ctx, 'server/panel.html') ?? '<!doctype html><meta charset="utf-8"><h1>panel.html missing</h1>';

    const owned = (userId: string): Set<string> => ownedByUser.get(userId) ?? new Set<string>();

    /** The player's line-up, loaded from that player's own storage on first use. */
    const lineupOf = (userId: string): string[] => {
      const cached = lineups.get(userId);
      if (cached) return cached;
      const stored = ctx.storage.forPlayer(userId).read<{ vehicles: string[] }>()?.vehicles ?? [];
      const fresh = stored.filter((name) => typeof name === 'string');
      lineups.set(userId, fresh);
      return fresh;
    };

    ctx.hooks.onDatasetsLoaded((datasets) => {
      catalogue = datasets.vehicles
        .filter((vehicle) => typeof vehicle.name === 'string' && vehicle.name !== '')
        .map((vehicle) => ({
          name: vehicle.name,
          rank: vehicle.rank ?? 0,
          unitClass: vehicle.unitClass ?? '',
          country: vehicle.country ?? '',
          branch: branchOfClass(vehicle.unitClass ?? ''),
        }));
      for (const vehicle of catalogue) known.add(vehicle.name);
      ctx.logger.info('united-action: ' + catalogue.length + ' vehicles available');
    });

    ctx.hooks.profile.onRefresh((profile, userId) => {
      activeUserId = userId;
      trimCrewSlots(profile, UN_SLOTS);
      const crews = ensureCrewSlots(profile, UN_SLOTS);
      const hangar = new Set((findBlock(profile, 'hangar')?.blocks ?? []).map((block) => block.name));
      ownedByUser.set(userId, hangar);

      // A slot may never hold a vehicle this player does not own: the client reacts badly when one
      // appears the moment it is unlocked.
      for (const crew of crews) {
        const vehicle = crewVehicleOf(crew);
        if (vehicle && (!hangar.has(vehicle) || !known.has(vehicle))) clearSlot(crew);
      }

      const stored = lineupOf(userId);
      if (pendingApply.has(userId)) {
        // The panel just saved: push its line-up into the crews.
        pendingApply.delete(userId);
        for (let i = 0; i < crews.length; i += 1) {
          if (stored[i] === undefined) clearSlot(crews[i]);
          else putVehicle(crews[i], stored[i]);
        }
        return;
      }

      // Otherwise the game is the source of truth: applying a slotbar preset, moving a vehicle by
      // hand or clearing a slot has to be adopted, not overwritten, or the client asserts that the
      // crew units were not changed.
      const adopted = crews.map((crew) => crewVehicleOf(crew) ?? '').filter((name) => name !== '');
      if (JSON.stringify(adopted) !== JSON.stringify(stored)) {
        lineups.set(userId, adopted);
        ctx.storage.forPlayer(userId).write({ vehicles: adopted });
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
      // The client may ask without an extension: look the file up with each supported one.
      const candidates = /\.[a-z0-9]+$/.test(name) ? [name] : [name + '.svg', name + '.avif', name + '.png'];
      for (const candidate of candidates) {
        const bytes = readBinary(ctx, join('assets', 'icons', candidate));
        if (bytes) return { status: 200, contentType: contentTypeOf(candidate), body: bytes };
      }
      return { status: 404, contentType: 'text/plain; charset=utf-8', body: 'no icon' };
    });
    ctx.routes.http.register('/api/vehicles', (request) => {
      // Must use the same account as /api/lineup: a panel bound to A must not see B's hangar.
      const requested = request.query.player ?? '';
      const player = requested !== '' ? requested : activeUserId;
      const hangar = player && ownedByUser.has(player) ? owned(player) : new Set<string>();
      return json(200, {
        slots: UN_SLOTS,
        player,
        ready: player !== null && ownedByUser.has(player) && known.size > 0,
        vehicles: catalogue.map((vehicle) => ({ ...vehicle, owned: hangar.has(vehicle.name) })),
      });
    });
    ctx.routes.http.register('/api/session', () => json(200, {
      player: activeUserId,
      players: [...ownedByUser.keys()],
    }));
    ctx.routes.http.register('/api/config', (request) => {
      if (request.method === 'GET') return json(200, { slots: UN_SLOTS, min: 1, max: MAX_UN_SLOTS });
      const raw = typeof request.body === 'string' ? request.body : Buffer.from(request.body ?? new Uint8Array()).toString('utf8');
      let parsed: unknown;
      try { parsed = JSON.parse(raw || '{}'); } catch { return json(400, { ok: false, error: 'BAD_JSON' }); }
      const wanted = (parsed as { slots?: unknown })?.slots;
      if (typeof wanted !== 'number' || !Number.isFinite(wanted)) return json(400, { ok: false, error: 'BAD_REQUEST' });
      UN_SLOTS = Math.min(MAX_UN_SLOTS, Math.max(1, Math.trunc(wanted)));
      writeFileSync(join(ctx.modDir, 'united-action.config.json'), JSON.stringify({ slots: UN_SLOTS }, null, 2) + '\n', 'utf8');
      ctx.logger.info('united-action: line-up slots set to ' + UN_SLOTS);
      return json(200, { ok: true, slots: UN_SLOTS });
    });
    ctx.routes.http.register('/api/lineup', (request) => {
      if (!known.size) return json(409, { ok: false, error: 'NO_CATALOGUE' });
      // The panel names the account it was opened for: the player whose profile the server read
      // last may be someone else (another local account entering the hangar in between).
      const requested = request.query.player ?? '';
      const player = requested !== '' ? requested : activeUserId;
      if (!player || !ownedByUser.has(player)) return json(409, { ok: false, error: 'NO_PROFILE' });
      if (request.method === 'GET') return json(200, { slots: UN_SLOTS, player, vehicles: lineupOf(player) });
      const raw = typeof request.body === 'string' ? request.body : Buffer.from(request.body ?? new Uint8Array()).toString('utf8');
      let parsed: unknown;
      try { parsed = JSON.parse(raw || '{}'); } catch { return json(400, { ok: false, error: 'BAD_JSON' }); }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return json(400, { ok: false, error: 'BAD_REQUEST' });
      }
      const list = (parsed as { vehicles?: unknown }).vehicles;
      if (!Array.isArray(list)) return json(400, { ok: false, error: 'BAD_REQUEST' });
      const hangar = owned(player);
      const accepted = list.filter((name): name is string => typeof name === 'string' && known.has(name) && hangar.has(name)).slice(0, UN_SLOTS);
      lineups.set(player, accepted);
      pendingApply.add(player);
      ctx.storage.forPlayer(player).write({ vehicles: accepted });
      return json(200, { ok: true, player, vehicles: accepted });
    });
    ctx.routes.http.register('/status', () => json(200, {
      slots: UN_SLOTS,
      player: activeUserId,
      lineup: activeUserId ? lineupOf(activeUserId) : [],
      catalogue: catalogue.length,
      owned: activeUserId ? owned(activeUserId).size : 0,
    }));
  },
};

function json(status: number, value: unknown) {
  return { status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(value) };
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
  const united = crews.blocks.filter((crew) => /^c\d+$/.test(crew.name) && crewCountry(crew) === COUNTRY);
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
  let united = crews.blocks.filter((crew) => /^c\d+$/.test(crew.name) && crewCountry(crew) === COUNTRY);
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
  return united.slice(0, slots);
}

/** The vehicle currently sitting in a crew slot, if any. */
function crewVehicleOf(crew: Blk): string | undefined {
  const aircrafts = crew.blocks.find((block) => block.name === 'aircrafts');
  const current = aircrafts?.params.find((param) => param.name === 'current');
  return current?.value.type === 'string' && current.value.value !== '' ? current.value.value : undefined;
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

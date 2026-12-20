#!/usr/bin/env node
/**
 * Self-check for wto-united-action. Zero dependencies: the BLK/vromfs readers are vendored under
 * tools/lib, so this runs anywhere Node 24 is installed.
 *
 *   node tools/self-check.mjs                       structural + server checks
 *   node tools/self-check.mjs --game "<client dir>"  also match every GUI patch fragment against
 *                                                  the client's own scripts and the vehicle list
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeBlk } from './lib/blk/src/index.ts';
import { readArchive, getFile } from './lib/vromfs/src/index.ts';
import { sharedNames } from './lib/archive-names.mjs';
import { patchFolders, readPatch } from './lib/gui-patches.mjs';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const token = process.argv[i];
  if (!token.startsWith('--')) continue;
  const eq = token.indexOf('=');
  if (eq >= 0) args.set(token.slice(0, eq), token.slice(eq + 1));
  else if (i + 1 < process.argv.length) args.set(token, process.argv[(i += 1)]);
}
const toolsDir = dirname(fileURLToPath(import.meta.url));
const modDir = resolve(args.get('--mod') ?? join(toolsDir, '..'));
const gameArg = args.get('--game');

const problems = [];
const report = (ok, label, detail) => {
  console.log((ok ? '  ok   ' : '  FAIL ') + label + (detail ? ' :: ' + detail : ''));
  if (!ok) problems.push(label);
};
const read = (relative) => {
  try { return readFileSync(join(modDir, relative), 'utf8'); } catch { return ''; }
};
const fragment = (dir, name) => read(join('client', 'gui-patches', dir, name)).replace(/\r\n/g, '\n').trimEnd();
const matchesOnce = (haystack, needle) => needle.length > 0 && haystack.replace(/\r\n/g, '\n').split(needle).length - 1 === 1;

console.log('mod folder: ' + modDir);

// ------------------------------------------------------------------ manifest & generated data
report(read('mod.jsonc').includes('"id": "jiabailisan.united-action"'), 'mod.jsonc id');
report(read('server/index.ts').length > 0, 'server/index.ts');
report(read('server/panel.html').includes('I18N') && read('server/panel.html').includes('ua-lang'), 'server/panel.html (bilingual)');
report(read('client/packs/char.vromfs.bin/config/shop.blk.patch.blk').includes('country_un {'), 'client data generated', read('client/packs/char.vromfs.bin/config/shop.blk.patch.blk') ? '' : 'run: node tools/generate.mjs --game "<client>" --out .');
report(read('client/packs/char.vromfs.bin/config/rank.blk.patch.blk').includes('country_un'), 'rank gates patch');
report(read('client/packs/aces.vromfs.bin/config/gui.blk.patch.blk').includes('country_un'), 'flag preset patch');
report(read('client/packs/lang.vromfs.bin/lang/_common_languages.csv.patch.csv').includes('联合行动'), 'country name patch');
report(read('client/packs/lang.vromfs.bin/lang/menu.csv.patch.csv').includes('unitedActionPanel'), 'menu label patch');
report(existsSync(join(modDir, 'client/packs/ui/atlases.vromfs.bin/gameuiskin/flag_invisible.svg')), 'flag art');
for (const dir of ['un-flag-icon', 'flag-fallback', 'panel-menu', 'panel-menu-sections', 'un-crew-assign', 'un-preset-guard']) {
  report(existsSync(join(modDir, 'client/gui-patches', dir, 'patch.jsonc')), 'gui patch ' + dir);
}
if (existsSync(join(modDir, 'assets', 'icons'))) report(true, 'panel icons');
else console.log('  note  panel icons not generated yet (run tools/generate.mjs)');
report(existsSync(join(modDir, 'assets', 'names.json')), 'panel names');
report(existsSync(join(modDir, 'assets', 'countries.json')), 'panel countries');

// GUI fragment fingerprints: the offline half of the client check, and the only half CI can run
// (the game scripts are not in the repository).
const guiFixtures = join(toolsDir, 'check-gui-fixtures.mjs');
if (existsSync(guiFixtures)) {
  try {
    execFileSync(process.execPath, [guiFixtures], { stdio: 'pipe' });
    report(true, 'gui fragment fixtures (offline)');
  } catch {
    report(false, 'gui fragment fixtures (offline)', 'run node tools/check-gui-fixtures.mjs to see the details');
  }
}

// ------------------------------------------------------------------ client scripts
if (gameArg) {
  const game = existsSync(join(gameArg, 'wtoffline/stock/char.vromfs.bin')) ? join(gameArg, 'wtoffline/stock') : gameArg;
  const char = readArchive(readFileSync(join(game, 'char.vromfs.bin')));
  const gui = readArchive(readFileSync(join(game, 'gui.vromfs.bin')));
  const script = (pack, path) => Buffer.from(getFile(pack, path)).toString('utf8');
  const patchesRoot = join(modDir, 'client', 'gui-patches');
  for (const folder of patchFolders(patchesRoot)) {
    const patch = readPatch(patchesRoot, folder);
    const matching = patch.variants.find((variant) =>
      gui.files.has(variant.file) && variant.edits.every((edit) => matchesOnce(script(gui, variant.file), edit.find)));
    report(matching !== undefined,
      'gui patch ' + folder + ' matches this client',
      matching ? ('variant=' + matching.writtenFor + ' file=' + matching.file) : 'no matching variant');
  }
  // The fragments above are only meaningful for the build they were recorded from: fingerprint
  // every target script (tools/fixtures/gui-patches.json) and confirm this client is that build.
  if (existsSync(guiFixtures)) {
    try {
      execFileSync(process.execPath, [guiFixtures, '--game', gameArg], { stdio: 'pipe' });
      report(true, 'gui fixtures were recorded from this client build');
    } catch {
      report(false, 'gui fixtures were recorded from this client build', 'run node tools/check-gui-fixtures.mjs --game "<client>"');
    }
  }
  const wpcost = decodeBlk(getFile(char, 'config/wpcost.blk'), sharedNames(char));
  const listed = [...read('client/packs/char.vromfs.bin/config/shop.blk.patch.blk').matchAll(/^ {6}([a-zA-Z0-9_.-]+) \{$/gm)].map((m) => m[1]);
  const known = new Set(wpcost.blocks.map((block) => block.name));
  const missing = listed.filter((id) => !known.has(id));
  report(missing.length === 0, 'every tree entry exists in wpcost.blk', missing.slice(0, 5).join(','));
  const rank = decodeBlk(getFile(char, 'config/rank.blk'), sharedNames(char));
  const crewSlots = rank.blocks.find((b) => b.name === 'crew_slots');
  const slotNames = (crewSlots?.blocks ?? []).map((b) => b.name);
  report(slotNames.includes('slot0') && slotNames.includes('slot10'), 'crew slot table can be extended', slotNames.slice(-3).join(','));
}

// ------------------------------------------------------------------ server behaviour
// The server reads united-action.config.json at setup, so pin it to the default for the run and
// restore the user's value afterwards (an interrupted run must not leave the file changed).
const configPathEarly = join(modDir, 'united-action.config.json');
const originalConfigEarly = existsSync(configPathEarly) ? readFileSync(configPathEarly, 'utf8') : null;
writeFileSync(configPathEarly, JSON.stringify({ slots: 10 }) + '\n');

// Every exit path has to give the player's file back: a failing check must not leave the test
// value behind, and the exit hook also covers an unexpected throw.
const restoreConfig = () => {
  try {
    if (originalConfigEarly !== null) writeFileSync(configPathEarly, originalConfigEarly);
    else rmSync(configPathEarly, { force: true });
  } catch { /* nothing sensible to do while exiting */ }
};
process.on('exit', restoreConfig);

const server = await import(pathToFileURL(join(modDir, 'server/index.ts')).href);
const stores = new Map();
const routes = new Map();
let datasetsHook, cataloguesHook, refreshHook;
server.default.setup({
  modDir,
  logger: { info() {}, warn() {} },
  storage: {
    forPlayer(userId) {
      if (!stores.has(userId)) stores.set(userId, { value: undefined });
      const slot = stores.get(userId);
      return { read: () => slot.value, write: (value) => { slot.value = value; } };
    },
  },
  hooks: {
    onDatasetsLoaded(fn) { datasetsHook = fn; },
    onCataloguesReady(fn) { cataloguesHook = fn; },
    profile: { onRefresh(fn) { refreshHook = fn; } },
  },
  routes: { http: { register(path, fn) { routes.set(path, fn); } } },
});
report(['/panel', '/api/vehicles', '/api/lineup', '/api/countries', '/api/names', '/flag.svg', '/icon/*'].every((path) => routes.has(path)), 'http routes');

const profileOf = (owned) => ({
  name: 'profile',
  params: [],
  blocks: [{ name: 'hangar', params: [], blocks: owned.map((name) => ({ name, params: [], blocks: [] })) }],
});
// The same shape the server hands to every mod: one live map behind get()/set(), which is what
// another mod's datasets.set('vehicle-catalogue', ...) goes through.
const datasetStore = new Map();
const datasetView = () => ({
  get vehicles() { return datasetStore.get('vehicle-catalogue') ?? []; },
  get: (id) => datasetStore.get(id),
  set: (id, value) => { datasetStore.set(id, value); },
});
datasetStore.set('vehicle-catalogue', [
  { name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa' },
  { name: 'us_f2a', rank: 1, unitClass: 'exp_fighter', country: 'country_usa' },
  { name: 'jp_type_11', rank: 2, unitClass: 'exp_naval_ferry_barge', country: 'country_japan' },
]);
report(typeof datasetsHook === 'function', 'datasets hook registered');
report(typeof cataloguesHook === 'function', 'catalogues-ready hook registered');
datasetsHook(datasetView());
cataloguesHook?.();

const lineupRoute = routes.get('/api/lineup');
// The panel's own fetch: served from the local server, so the request carries that Host and the
// matching Origin. The origin guard has its own tests below.
const PANEL_HOST = '127.0.0.1:27015';
const localHeaders = { host: PANEL_HOST, origin: 'http://' + PANEL_HOST };
const httpPost = (route, path, query, body, headers) => route({
  method: 'POST', path, query: query ?? {}, headers: headers === undefined ? localHeaders : headers, body,
});
const post = (vehicles, body, headers) => JSON.parse(httpPost(lineupRoute, '/api/lineup', {}, body ?? JSON.stringify({ vehicles }), headers).body);

const profileA = profileOf(['us_m2a4']);
const profileB = profileOf(['us_f2a']);
const profileD = profileOf(['us_m2a4', 'us_f2a']);

// The panel acts for the player whose profile was read last, so refresh before each save.
refreshHook(profileA, 'user-a');
report(post(['us_m2a4']).vehicles.join() === 'us_m2a4', 'player A saves their own vehicle');
refreshHook(profileB, 'user-b');
report(post(['us_f2a']).vehicles.join() === 'us_f2a', 'player B saves a different vehicle');
report(JSON.stringify(stores.get('user-a').value.vehicles) === JSON.stringify(['us_m2a4']), 'storage is per player (A)', JSON.stringify(stores.get('user-a').value));
report(JSON.stringify(stores.get('user-b').value.vehicles) === JSON.stringify(['us_f2a']), 'storage is per player (B)', JSON.stringify(stores.get('user-b').value));

const crewsA = profileA.blocks.find((block) => block.name === 'crews');
report((crewsA?.blocks ?? []).length === 10, 'ten crew slots created');
report((crewsA?.blocks ?? []).every((crew) => crew.params.some((p) => p.name === 'country' && p.value.value === 'country_un')), 'slots belong to country_un');
refreshHook(profileA, 'user-a');
const slotOf = (profile) => profile.blocks.find((b) => b.name === 'crews').blocks[0].blocks.find((b) => b.name === 'aircrafts');
const currentOf = (profile) => (slotOf(profile).params.find((p) => p.name === 'current') || {}).value;
report(currentOf(profileA) && currentOf(profileA).value === 'us_m2a4', "slot 1 holds A vehicle", JSON.stringify(currentOf(profileA)));
report(currentOf(profileA).value !== 'us_f2a', "B vehicle does not leak into A");

// Switching the slot never loses training history.
refreshHook(profileD, 'user-d');
post(['us_m2a4']);
refreshHook(profileD, 'user-d');
post(['us_f2a']);
refreshHook(profileD, 'user-d');
post(['us_m2a4']);
refreshHook(profileD, 'user-d');
const trainedD = slotOf(profileD).params.filter((p) => p.name === 'trained').map((p) => p.value.value);
report(trainedD.includes('us_m2a4') && trainedD.includes('us_f2a'), 'training history is preserved', JSON.stringify(trainedD));

// the panel names its account, so a profile read for another one cannot hijack the write
report(routes.has('/api/session'), 'session route');
const call = (query, body) => JSON.parse(httpPost(lineupRoute, '/api/lineup', query || {}, body ?? JSON.stringify({ vehicles: ['us_m2a4'] })).body);
refreshHook(profileB, 'user-b');
report(call({ player: 'user-a' }).vehicles.join() === 'us_m2a4', 'explicit player wins over the last read profile');
report(JSON.stringify(stores.get('user-b').value.vehicles) === JSON.stringify(['us_f2a']), 'the active player stays untouched', JSON.stringify(stores.get('user-b').value));
report(call({ player: 'ghost' }).error === 'NO_PROFILE', 'unknown player is rejected');
const gotA = JSON.parse(lineupRoute({ method: 'GET', path: '/api/lineup', query: { player: 'user-a' } }).body);
report(gotA.player === 'user-a' && gotA.vehicles.join() === 'us_m2a4', 'GET honours the named player');
const errBody = JSON.parse(httpPost(lineupRoute, '/api/lineup', { player: 'ghost' }, '{}').body);
report(errBody.ok === false && !('vehicles' in errBody), 'error payload carries no vehicles array');

// ownership must follow the same account as the line-up
const vehiclesFor = (query) => JSON.parse(routes.get('/api/vehicles')({ method: 'GET', path: '/api/vehicles', query: query || {} }).body);
const vhA = vehiclesFor({ player: 'user-a' });
report(vhA.player === 'user-a' && vhA.vehicles.find((v) => v.name === 'us_m2a4').owned === true
  && vhA.vehicles.find((v) => v.name === 'us_f2a').owned === false, 'ownership follows the named player');
const vhB = vehiclesFor({ player: 'user-b' });
report(vhB.vehicles.find((v) => v.name === 'us_f2a').owned === true, 'the other account keeps its own ownership');
const sessionBody = JSON.parse(routes.get('/api/session')({ method: 'GET', path: '/api/session', query: {} }).body);
report(sessionBody.players.indexOf('user-a') >= 0 && sessionBody.players.indexOf('user-b') >= 0, 'session lists every read profile', JSON.stringify(sessionBody.players));

// crew ids avoid archived slots
const archived = profileOf([]);
archived.blocks.push({ name: 'crews', params: [], blocks: [{ name: 'c0', params: [{ name: 'country', value: { type: 'string', value: 'country_usa' } }], blocks: [] }] });
archived.blocks.push({ name: 'wtoClosedCrews', params: [], blocks: [{ name: 'c1', params: [{ name: 'country', value: { type: 'string', value: 'country_usa' } }], blocks: [] }] });
refreshHook(archived, 'user-c');
const archivedCrews = archived.blocks.find((block) => block.name === 'crews').blocks.map((entry) => entry.name);
report(!archivedCrews.includes('c1') && archivedCrews.includes('c2'), 'new crew ids skip archived slots', archivedCrews.join(','));

// icon can be requested without an extension (the icon set itself is generated, so use a temp one)
const iconDir = join(modDir, 'assets', 'icons');
const tempIcon = join(iconDir, 'us_m2a4.svg');
const hadIconDir = existsSync(iconDir);
const madeIcon = !existsSync(tempIcon);
if (madeIcon) { mkdirSync(iconDir, { recursive: true }); writeFileSync(tempIcon, '<svg/>'); }
const icon = routes.get('/icon/*')({ method: 'GET', path: '/mods/jiabailisan.united-action/icon/us_m2a4', query: {} });
report(icon.status === 200, 'icon resolves without an extension', String(icon.status));
if (madeIcon) rmSync(tempIcon, { force: true });
if (!hadIconDir && existsSync(iconDir) && readdirSync(iconDir).length === 0) rmSync(iconDir, { recursive: true, force: true });

// malformed bodies
report(JSON.parse(httpPost(lineupRoute, '/api/lineup', {}, 'null').body).error === 'BAD_REQUEST', 'null body rejected');
report(JSON.parse(httpPost(lineupRoute, '/api/lineup', {}, '{').body).error === 'BAD_JSON', 'broken json rejected');

// coastal classes map to the boats branch
const catalogue = JSON.parse(routes.get('/api/vehicles')({ method: 'GET', path: '/api/vehicles', query: {} }).body);
report(catalogue.vehicles.find((v) => v.name === 'jp_type_11')?.branch === 'boats', 'coastal classes map to boats');

// panel state machine (account switching, drafts, stale responses) runs in its own process
const panelCheck = join(dirname(fileURLToPath(import.meta.url)), 'panel-check.mjs');
if (existsSync(panelCheck)) {
  try {
    execFileSync(process.execPath, [panelCheck], { stdio: 'pipe' });
    report(true, 'panel state machine');
  } catch {
    report(false, 'panel state machine', 'run node tools/panel-check.mjs to see the details');
  }
}

// configurable line-up size, driven from the panel through /api/config
const configRoute = routes.get('/api/config');
const configPath = join(modDir, 'united-action.config.json');
const originalConfig = existsSync(configPath) ? readFileSync(configPath, 'utf8') : null;
try {
  const cfgGet = JSON.parse(configRoute({ method: 'GET', path: '/api/config', query: {} }).body);
  report(cfgGet.slots === 10 && cfgGet.max === 100, 'config API reports the current size', JSON.stringify(cfgGet));

  const grown = JSON.parse(httpPost(configRoute, '/api/config', {}, JSON.stringify({ slots: 20 })).body);
  report(grown.ok === true && grown.slots === 20, 'config API accepts 20 slots', JSON.stringify(grown));
  const wide = { name: 'profile', params: [], blocks: [{ name: 'hangar', params: [], blocks: [] }] };
  refreshHook(wide, 'user-wide');
  report((wide.blocks.find((b) => b.name === 'crews')?.blocks ?? []).length === 20, 'twenty crew slots are created');
  report(JSON.parse(readFileSync(configPath, 'utf8')).slots === 20, 'the size is persisted to united-action.config.json');
  report(readdirSync(modDir).filter((name) => name.startsWith('united-action.config.json.')).length === 0, 'a saved size leaves no temp file behind');

  const shrunk = JSON.parse(httpPost(configRoute, '/api/config', {}, JSON.stringify({ slots: 5 })).body);
  report(shrunk.slots === 5, 'config API accepts 5 slots');
  refreshHook(wide, 'user-wide');
  report((wide.blocks.find((b) => b.name === 'crews')?.blocks ?? []).length === 5, 'surplus slots are removed from the active list');
  report((wide.blocks.find((b) => b.name === 'wtoClosedCrews')?.blocks ?? []).length === 15, 'surplus slots are parked as closed crews');

  const clamped = JSON.parse(httpPost(configRoute, '/api/config', {}, JSON.stringify({ slots: 999 })).body);
  report(clamped.slots === 100, 'out-of-range values are clamped to the 100 hard cap');
  const bad = JSON.parse(httpPost(configRoute, '/api/config', {}, JSON.stringify({ slots: 'x' })).body);
  report(bad.ok === false && bad.error === 'BAD_REQUEST', 'non-numeric size is rejected');
} finally {
  if (originalConfig !== null) writeFileSync(configPath, originalConfig);
}

// ---------------------------------------------------------------- audit regressions
// the config file is written atomically and a failing write is reported, not swallowed
{
  // Inside a copy of the mod folder, united-action.config.json is a *directory*: the temp file
  // can be created, the rename over the target cannot, so the failure path runs on any OS
  // without relying on folder permissions.
  const blockedDir = join(modDir, 'tools', '.tmp-atomic-write');
  rmSync(blockedDir, { recursive: true, force: true });
  mkdirSync(join(blockedDir, 'united-action.config.json'), { recursive: true });
  try {
    const blockedRoutes = new Map();
    const blocked = await import(pathToFileURL(join(modDir, 'server/index.ts')).href + '?atomic=' + Date.now());
    blocked.default.setup({
      modDir: blockedDir,
      logger: { info() {}, warn() {} },
      storage: { forPlayer() { return { read: () => undefined, write() {} }; } },
      hooks: { onDatasetsLoaded() {}, profile: { onRefresh() {} } },
      routes: { http: { register(path, fn) { blockedRoutes.set(path, fn); } } },
    });
    const configRoute = blockedRoutes.get('/api/config');
    const failed = httpPost(configRoute, '/api/config', {}, JSON.stringify({ slots: 30 }));
    const payload = JSON.parse(failed.body);
    report(failed.status === 500 && payload.ok === false && payload.error === 'WRITE_FAILED',
      'a config write that cannot land reports WRITE_FAILED', JSON.stringify(payload));
    report(JSON.parse(configRoute({ method: 'GET', path: '/api/config', query: {} }).body).slots === 10,
      'a failed config write keeps the previous size');
    const leftover = readdirSync(blockedDir).filter((name) => name.startsWith('united-action.config.json.'));
    report(leftover.length === 0, 'a failed config write leaves no temp file', leftover.join(','));
  } finally {
    rmSync(blockedDir, { recursive: true, force: true });
  }
}

const slotVehicleIn = (crew) => (crew.blocks.find((b) => b.name === 'aircrafts')?.params ?? []).find((p) => p.name === 'current')?.value.value ?? '';
const crewIds = (profile) => profile.blocks.find((b) => b.name === 'crews').blocks.map((c) => c.name);
const configPost = (slots) => JSON.parse(httpPost(routes.get('/api/config'), '/api/config', {}, JSON.stringify({ slots })).body);

// a write is accepted only from the panel the local server itself serves
{
  const originProfile = profileOf(['us_m2a4']);
  refreshHook(originProfile, 'user-origin');
  const saveWith = (headers) => {
    const response = httpPost(lineupRoute, '/api/lineup', { player: 'user-origin' }, JSON.stringify({ vehicles: ['us_m2a4'] }), headers);
    return { status: response.status, body: JSON.parse(response.body) };
  };
  const slotsBefore = JSON.parse(routes.get('/api/config')({ method: 'GET', path: '/api/config', query: {} }).body).slots;
  const foreignOrigin = saveWith({ host: PANEL_HOST, origin: 'http://evil.example' });
  report(foreignOrigin.status === 403 && foreignOrigin.body.error === 'FORBIDDEN_ORIGIN',
    'a page on another origin cannot save a line-up', JSON.stringify(foreignOrigin));
  report((stores.get('user-origin') ?? {}).value === undefined, 'a refused write touches no storage');
  report(saveWith({ host: 'evil.example', origin: 'http://evil.example' }).status === 403,
    'a request addressed to another host cannot save a line-up');
  report(saveWith({ host: '127.0.0.1:27015', origin: 'http://127.0.0.1:27016' }).status === 403,
    'another local port is still another origin');
  report(saveWith({}).status === 403, 'a write with no Host header is refused');
  report(saveWith({ host: PANEL_HOST }).status === 200,
    'a write without Origin is accepted (curl, or an engine that omits it)');
  report(saveWith({ host: 'localhost:27015', origin: 'http://localhost:27015' }).status === 200,
    'the localhost panel page is accepted');
  report(saveWith({ Host: PANEL_HOST, Origin: 'http://127.0.0.1:27015' }).status === 200,
    'header names are matched case-insensitively');
  const refusedConfig = httpPost(routes.get('/api/config'), '/api/config', {}, JSON.stringify({ slots: 12 }),
    { host: PANEL_HOST, origin: 'http://evil.example' });
  report(refusedConfig.status === 403 && JSON.parse(refusedConfig.body).error === 'FORBIDDEN_ORIGIN',
    'a page on another origin cannot change the slot count');
  report(JSON.parse(routes.get('/api/config')({ method: 'GET', path: '/api/config', query: {} }).body).slots === slotsBefore,
    'a refused slot change keeps the size');
}

// P1: a saved line-up must survive a server restart (the pending flag is persisted now)
{
  const p1 = profileOf(['us_m2a4']);
  refreshHook(p1, 'user-restart');
  post(['us_m2a4']);
  const restarted = await import(pathToFileURL(join(modDir, 'server/index.ts')).href + '?restart=' + Date.now());
  let rDatasets = null; let rRefresh = null;
  restarted.default.setup({
    modDir,
    logger: { info() {}, warn() {} },
    storage: { forPlayer(userId) { if (!stores.has(userId)) stores.set(userId, { value: undefined }); const slot = stores.get(userId); return { read: () => slot.value, write: (value) => { slot.value = value; } }; } },
    hooks: { onDatasetsLoaded(fn) { rDatasets = fn; }, profile: { onRefresh(fn) { rRefresh = fn; } } },
    routes: { http: { register() {} } },
  });
  rDatasets({ vehicles: [{ name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa' }, { name: 'us_f2a', rank: 1, unitClass: 'exp_fighter', country: 'country_usa' }] });
  const fresh = profileOf(['us_m2a4']);
  rRefresh(fresh, 'user-restart');
  const crews = fresh.blocks.find((b) => b.name === 'crews').blocks;
  report(slotVehicleIn(crews[0]) === 'us_m2a4', 'saved line-up survives a server restart');
}

// P2a: shrinking and growing again must reopen the archived crews, not create new ones
{
  configPost(10);
  const p2 = profileOf(['us_m2a4']);
  refreshHook(p2, 'user-grow');
  const before = crewIds(p2);
  configPost(5);
  refreshHook(p2, 'user-grow');
  configPost(10);
  refreshHook(p2, 'user-grow');
  const after = crewIds(p2);
  report(after.length === 10 && after.slice(0, 10).join() === before.slice(0, 10).join(), 'growing again reopens the archived crews', after.join(','));
  report((p2.blocks.find((b) => b.name === 'wtoClosedCrews')?.blocks ?? []).length === 0, 'reopened crews leave the archive');
  configPost(10);
}

// P2b: an empty slot keeps its position, so the vehicle below never changes crew
{
  const p3 = profileOf(['us_m2a4', 'us_f2a']);
  refreshHook(p3, 'user-hole');
  const saved = post([null, 'us_f2a']);
  report(saved.vehicles.length === 2 && saved.vehicles[0] === null && saved.vehicles[1] === 'us_f2a', 'the panel can save an empty first slot', JSON.stringify(saved.vehicles));
  refreshHook(p3, 'user-hole');
  refreshHook(p3, 'user-hole');
  const crews = p3.blocks.find((b) => b.name === 'crews').blocks;
  report(slotVehicleIn(crews[0]) === '' && slotVehicleIn(crews[1]) === 'us_f2a', 'an empty slot keeps its position after a refresh');
  report(JSON.stringify(JSON.parse(lineupRoute({ method: 'GET', path: '/api/lineup', query: { player: 'user-hole' } }).body).vehicles) === JSON.stringify([null, 'us_f2a']), 'the hole is not compacted away in storage');
  post(['us_m2a4']);
  refreshHook(p3, 'user-hole');
}

// P2c: a vehicle lost between saving and applying is dropped at apply time
{
  const p4 = profileOf(['us_f2a']);
  refreshHook(p4, 'user-lost');
  post(['us_f2a']);
  p4.blocks.find((b) => b.name === 'hangar').blocks = [];
  refreshHook(p4, 'user-lost');
  const crews = p4.blocks.find((b) => b.name === 'crews').blocks;
  report(slotVehicleIn(crews[0]) === '', 'an unowned vehicle is not written into a crew');
  report(JSON.stringify(stores.get('user-lost').value.vehicles) === '[]', 'the stored line-up drops the unowned vehicle');
}

// applying a slotbar preset changes crews without telling the panel: that must be adopted
const adoptProfile = { name: 'profile', params: [], blocks: [{ name: 'hangar', params: [], blocks: [{ name: 'us_m2a4', params: [], blocks: [] }, { name: 'us_f2a', params: [], blocks: [] }] }] };
refreshHook(adoptProfile, 'user-adopt');
const adoptCrews = adoptProfile.blocks.find((b) => b.name === 'crews').blocks;
const setCrew = (crew, vehicle) => {
  const aircrafts = crew.blocks.find((b) => b.name === 'aircrafts') ?? { name: 'aircrafts', params: [], blocks: [] };
  if (!crew.blocks.some((b) => b.name === 'aircrafts')) crew.blocks.push(aircrafts);
  aircrafts.params = [{ name: 'current', value: { type: 'string', value: vehicle } }];
};
setCrew(adoptCrews[0], 'us_f2a');
refreshHook(adoptProfile, 'user-adopt');
const slotVehicle = (crew) => (crew.blocks.find((b) => b.name === 'aircrafts')?.params ?? []).find((p) => p.name === 'current')?.value.value ?? '';
report(slotVehicle(adoptCrews[0]) === 'us_f2a', 'in-game crew change survives a refresh');
report(JSON.parse(lineupRoute({ method: 'GET', path: '/api/lineup', query: { player: 'user-adopt' } }).body).vehicles[0] === 'us_f2a', 'in-game crew change is adopted into the panel line-up');

// audit follow-up: a restored crew must land at its id position, not at the end of the list
{
  const legacy = {
    name: 'profile',
    params: [],
    blocks: [
      { name: 'hangar', params: [], blocks: [{ name: 'us_m2a4', params: [], blocks: [] }] },
      { name: 'crews', params: [], blocks: [
        { name: 'c9', params: [{ name: 'country', value: { type: 'string', value: 'country_un' } }], blocks: [{ name: 'aircrafts', params: [{ name: 'current', value: { type: 'string', value: 'us_m2a4' } }], blocks: [] }] },
      ] },
      { name: 'wtoClosedCrews', params: [], blocks: [
        { name: 'c1', params: [{ name: 'country', value: { type: 'string', value: 'country_un' } }], blocks: [{ name: 'aircrafts', params: [{ name: 'trained', value: { type: 'string', value: 'us_m2a4' } }], blocks: [] }] },
      ] },
    ],
  };
  refreshHook(legacy, 'user-legacy');
  const list = legacy.blocks.find((b) => b.name === 'crews').blocks
    .filter((c) => /^c\d+$/.test(c.name) && c.params.some((p) => p.name === 'country' && p.value.value === 'country_un'))
    .map((c) => c.name);
  const ids = list.map((n) => Number(n.slice(1)));
  const sorted = ids.every((v, i) => i === 0 || ids[i - 1] < v);
  report(sorted && list[0] === 'c1', 'restored crew lands in id order', list.join(','));
  report(JSON.parse(lineupRoute({ method: 'GET', path: '/api/lineup', query: { player: 'user-legacy' } }).body).vehicles[1] === 'us_m2a4', 'panel index matches the client slot order');
}

// units the branch has no page for are never offered and never written
{
  const originalCatalogue = datasetStore.get('vehicle-catalogue');
  datasetStore.set('vehicle-catalogue', [
    { name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa' },
    { name: 'us_rifleman', rank: 1, unitClass: 'exp_human', country: 'country_usa' },
    { name: 'us_truck', rank: 1, unitClass: 'exp_transport', country: 'country_usa' },
  ]);
  const infantry = profileOf(['us_m2a4', 'us_rifleman', 'us_truck']);
  refreshHook(infantry, 'user-infantry');
  const offered = JSON.parse(routes.get('/api/vehicles')({ method: 'GET', path: '/api/vehicles', query: {} }).body).vehicles;
  report(!offered.some((v) => v.name === 'us_rifleman') && !offered.some((v) => v.name === 'us_truck'),
    'units without a branch page are not offered in the panel', offered.map((v) => v.name).join(','));
  report(offered.some((v) => v.name === 'us_m2a4'), 'branch units are still offered');
  const saved = post(['us_rifleman', 'us_m2a4']);
  report(saved.vehicles.length === 2 && saved.vehicles[0] === null && saved.vehicles[1] === 'us_m2a4',
    'a save cannot put a unit without a branch page into a slot', JSON.stringify(saved.vehicles));
  refreshHook(infantry, 'user-infantry');
  const infantryCrews = infantry.blocks.find((b) => b.name === 'crews').blocks;
  report(slotVehicleIn(infantryCrews[0]) === '' && slotVehicleIn(infantryCrews[1]) === 'us_m2a4',
    'the refused unit never reaches a crew');
  // A unit the game itself (or another mod's page) already placed is a real vehicle: it is kept,
  // so this rule never destroys a slot somebody else set up.
  setCrew(infantryCrews[5], 'us_rifleman');
  refreshHook(infantry, 'user-infantry');
  report(slotVehicleIn(infantryCrews[5]) === 'us_rifleman', 'a unit already in a crew is left alone');
  datasetStore.set('vehicle-catalogue', originalCatalogue);
  routes.get('/api/vehicles')({ method: 'GET', path: '/api/vehicles', query: {} });
}

// a catalogue another mod replaces after our snapshot must not be treated as unknown
{
  const originalCatalogue = datasetStore.get('vehicle-catalogue');
  datasetStore.set('vehicle-catalogue', [
    { name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa' },
    { name: 'us_new_tank', rank: 2, unitClass: 'exp_heavy_tank', country: 'country_usa' },
  ]);
  const replaced = profileOf(['us_new_tank']);
  refreshHook(replaced, 'user-replaced');
  const replacedCrews = replaced.blocks.find((b) => b.name === 'crews').blocks;
  setCrew(replacedCrews[0], 'us_new_tank');
  refreshHook(replaced, 'user-replaced');
  report(slotVehicleIn(replacedCrews[0]) === 'us_new_tank', 'a vehicle from a replaced catalogue keeps its slot');
  const listedAfterReplace = JSON.parse(routes.get('/api/vehicles')({ method: 'GET', path: '/api/vehicles', query: {} }).body);
  report(listedAfterReplace.vehicles.some((v) => v.name === 'us_new_tank'), 'the panel follows a replaced catalogue');
  // an in-place append (what datasets.vehicles.push() does) has to be picked up too
  datasetStore.get('vehicle-catalogue').push({ name: 'us_late_tank', rank: 1, unitClass: 'exp_tank', country: 'country_usa' });
  const listedAfterPush = JSON.parse(routes.get('/api/vehicles')({ method: 'GET', path: '/api/vehicles', query: {} }).body);
  report(listedAfterPush.vehicles.some((v) => v.name === 'us_late_tank'), 'the panel follows a catalogue that grew in place');
  datasetStore.set('vehicle-catalogue', originalCatalogue);
  routes.get('/api/vehicles')({ method: 'GET', path: '/api/vehicles', query: {} });
}

// shared() storage (mods-data) takes precedence over united-action.config.json
{
  let sharedValue = { slots: 7 };
  let sharedWrites = 0;
  const sharedRoutes = new Map();
  let sharedDatasets = null;
  let sharedRefresh = null;
  const playerStores = new Map();
  const sharedMod = await import(pathToFileURL(join(modDir, 'server/index.ts')).href + '?shared=' + Date.now());
  sharedMod.default.setup({
    modDir,
    logger: { info() {}, warn() {} },
    storage: {
      shared() {
        return {
          read: () => sharedValue,
          write: (value) => { sharedValue = value; sharedWrites += 1; },
        };
      },
      forPlayer(userId) {
        if (!playerStores.has(userId)) playerStores.set(userId, { value: undefined });
        const slot = playerStores.get(userId);
        return { read: () => slot.value, write: (value) => { slot.value = value; } };
      },
    },
    hooks: { onDatasetsLoaded(fn) { sharedDatasets = fn; }, profile: { onRefresh(fn) { sharedRefresh = fn; } } },
    routes: { http: { register(path, fn) { sharedRoutes.set(path, fn); } } },
  });
  sharedDatasets({
    vehicles: [
      { name: 'us_m2a4', rank: 1, unitClass: 'exp_tank', country: 'country_usa' },
      { name: 'us_f2a', rank: 1, unitClass: 'exp_fighter', country: 'country_usa' },
    ],
  });
  const sharedCfgRoute = sharedRoutes.get('/api/config');
  const sharedCfgGet = JSON.parse(sharedCfgRoute({ method: 'GET', path: '/api/config', query: {} }).body);
  report(sharedCfgGet.slots === 7 && sharedCfgGet.storage === 'mods-data', 'shared() config reads from mods-data', JSON.stringify(sharedCfgGet));
  const fileBefore = existsSync(join(modDir, 'united-action.config.json')) ? readFileSync(join(modDir, 'united-action.config.json'), 'utf8') : null;
  const sharedCfgPost = JSON.parse(httpPost(sharedCfgRoute, '/api/config', {}, JSON.stringify({ slots: 3 })).body);
  report(sharedCfgPost.ok === true && sharedCfgPost.slots === 3 && sharedCfgPost.storage === 'mods-data' && sharedWrites === 1,
    'shared() config writes go to mods-data', JSON.stringify(sharedCfgPost));
  report(sharedValue.slots === 3, 'mods-data store holds the updated slot count');
  const fileAfter = existsSync(join(modDir, 'united-action.config.json')) ? readFileSync(join(modDir, 'united-action.config.json'), 'utf8') : null;
  report(fileBefore === fileAfter, 'mods-data write leaves united-action.config.json untouched');

  // pending sync trims to UN_SLOTS and deduplicates vehicles if storage was edited externally
  const pTrim = profileOf(['us_m2a4', 'us_f2a']);
  playerStores.set('user-trim', { value: { vehicles: ['us_m2a4', 'us_m2a4', 'us_f2a', 'us_m2a4'], pending: true } });
  sharedRefresh(pTrim, 'user-trim');
  const trimCrews = pTrim.blocks.find((b) => b.name === 'crews').blocks;
  report(trimCrews.length === 3, 'shared() slot count creates three crews', String(trimCrews.length));
  report(slotVehicleIn(trimCrews[0]) === 'us_m2a4' && slotVehicleIn(trimCrews[1]) === '' && slotVehicleIn(trimCrews[2]) === 'us_f2a',
    'pending sync deduplicates vehicles across crews');
  report(JSON.stringify(playerStores.get('user-trim').value.vehicles) === JSON.stringify(['us_m2a4', null, 'us_f2a']),
    'pending sync trims and deduplicates stored line-up', JSON.stringify(playerStores.get('user-trim').value));

  // /api/lineup POST reports removed invalid/unowned/duplicate entries
  const filteredSave = JSON.parse(httpPost(sharedRoutes.get('/api/lineup'), '/api/lineup', { player: 'user-trim' },
    JSON.stringify({ vehicles: ['us_m2a4', 'us_m2a4', 'ghost_tank', 'us_f2a'] })).body);
  report(filteredSave.ok === true && Array.isArray(filteredSave.removed)
    && filteredSave.removed.includes('us_m2a4') && filteredSave.removed.includes('ghost_tank') && filteredSave.removed.includes('us_f2a'),
    'lineup save reports filtered/removed vehicles', JSON.stringify(filteredSave));
}

if (problems.length > 0) {
  console.log('\n' + problems.length + ' problem(s)');
  process.exitCode = 1;
} else {
  console.log('\nself-check passed');
}

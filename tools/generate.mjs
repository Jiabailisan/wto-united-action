/**
 * wto-united-action: generate the client data for the United Action country branch.
 *
 * Reads the player's read-only client packs and writes:
 *   client/packs/char.vromfs.bin/config/shop.blk.patch.blk   the country_un branch
 *   client/packs/char.vromfs.bin/config/rank.blk.patch.blk   rank gates + country list
 *   client/packs/aces.vromfs.bin/config/gui.blk.patch.blk    flag texture preset
 *   client/packs/lang.vromfs.bin/lang/_common_languages.csv.patch.csv
 *   client/packs/ui/atlases.vromfs.bin/gameuiskin/flag_invisible.svg
 *   client/gui-patches/**                                    tab icon + help menu entry
 *   assets/{icons,names.json,countries.json,flag-source.svg} web panel data
 *
 * Usage:
 *   node tools/generate.mjs --game "F:\\WTOffline" --out .
 * Options: --tree reserve|all (default reserve), --dry-run
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloneBlock, decodeBlk, findBlock, formatBlkText, parseSharedNameMap, setParam } from './lib/blk/src/index.ts';
import { readArchive, getFile, NAME_MAP_PATH } from './lib/vromfs/src/index.ts';
import { BRANCH_OF_CLASS, CLASS_ORDER, BRANCH_ORDER } from '../shared/vehicle-classes.mjs';

const CHAR = 'char.vromfs.bin';
const ACES = 'aces.vromfs.bin';
const LANG = 'lang.vromfs.bin';
const ATLASES = 'ui/atlases.vromfs.bin';
const FLAG_SLOT = 'gameuiskin/flag_invisible.svg';
const FLAG_ASSET = '#ui/gameuiskin#flag_invisible.svg';

/**
 * Rewritten player vehicles: an AI hull (model, weapons, damage) merged with a playable chassis
 * (physics, crew, cockpit). The result is written as a normal text .blk, not an include.
 */
const PILOT_UNITS = [
  { id: 'un_cn_destroyer_type052d', ai: 'ships/cn_destroyer_type052d', chassis: 'ussr_destroyer_pr56_bravy',
    folder: 'ships', country: 'country_china', branch: 'ships', unitClass: 'exp_destroyer', rank: 6,
    clone: 'ussr_destroyer_pr56_bravy', tags: 'ussr_destroyer_pr56_bravy',
    names: { en: 'Type 052D', zh: '052D 型驱逐舰' } },
  { id: 'un_ussr_ai_sam_launcher_5p85se', ai: 'tankmodels/ussr_ai_sam_launcher_5p85se', chassis: 'germ_iris_slm_launcher', role: 'launcher',
    folder: 'tankmodels', country: 'country_ussr', branch: 'army', unitClass: 'exp_SPAA', rank: 7,
    clone: 'ussr_tor_m1', tags: 'ussr_tor_m1',
    names: { en: 'S-300 launcher (5P85SE)', zh: 'S-300 发射车（5P85SE）' } },
  { id: 'un_ussr_ai_sam_radar_5n63s', ai: 'tankmodels/ussr_ai_sam_radar_5n63s', chassis: 'germ_iris_slm_fcs', role: 'radar',
    folder: 'tankmodels', country: 'country_ussr', branch: 'army', unitClass: 'exp_SPAA', rank: 7,
    clone: 'ussr_tor_m1', tags: 'ussr_tor_m1',
    names: { en: 'S-300 radar (5N63S)', zh: 'S-300 雷达车（5N63S）' } },
  { id: 'un_us_ai_sam_launcher_m901', ai: 'tankmodels/us_ai_sam_launcher_m901', chassis: 'us_nasams_launcher', role: 'launcher',
    folder: 'tankmodels', country: 'country_usa', branch: 'army', unitClass: 'exp_SPAA', rank: 7, speed: 0,
    clone: 'us_m163_vulcan', tags: 'us_m163_vulcan',
    names: { en: 'Patriot launcher (M901)', zh: '爱国者 发射车（M901）' } },
  { id: 'un_us_ai_sam_radar_an_mpq_53', ai: 'tankmodels/us_ai_sam_radar_an_mpq_53', chassis: 'us_nasams_fcs', role: 'radar',
    folder: 'tankmodels', country: 'country_usa', branch: 'army', unitClass: 'exp_SPAA', rank: 7, speed: 0,
    clone: 'us_m163_vulcan', tags: 'us_m163_vulcan',
    names: { en: 'Patriot radar (AN/MPQ-53)', zh: '爱国者 雷达车（AN/MPQ-53）' } },
];

const RADAR_BLOCKS = ['radarAnimations', 'sensors', 'antiAirComplexMenu'];
const CHASSIS_PARAMS = [
  'moveType', 'maxFwdSpeed', 'maxRevSpeed', 'maxAngSpeed', 'maxAccel', 'maxDecel',
  'maxAngAccel', 'maxAngAccel0', 'maxAngAccelV', 'groundNormSmoothViscosity', 'minDistBetween',
  'subclass', 'mass',
];

const PANEL_URL = 'http://{{LOCAL_ENDPOINT}}/mods/jiabailisan.united-action/panel';

const UNIT_FOLDERS = {
  aircraft: ['gamedata/flightmodels/'],
  helicopter: ['gamedata/flightmodels/'],
  tank: ['gamedata/units/tankmodels/'],
  ship: ['gamedata/units/ships/'],
  boat: ['gamedata/units/ships/'],
};

function parseArgs(argv) {
  const parsed = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const name = token.slice(2);
    if (name === 'dry-run') parsed.dryRun = true;
    else parsed[name.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = argv[(i += 1)];
  }
  return parsed;
}

const args = parseArgs(process.argv.slice(2));
if (!args.game || !args.out) {
  console.error('usage: node tools/generate.mjs --game "<client or stock dir>" --out "<mod dir>" [--tree reserve|all] [--dry-run]');
  process.exit(2);
}
const treeScope = args.tree ?? 'reserve';
if (treeScope !== 'reserve' && treeScope !== 'all') throw new Error('--tree must be reserve or all');

const game = resolveGame(args.game);
const out = args.out;

const charArchive = readArchive(readFileSync(join(game, CHAR)));
const acesArchive = readArchive(readFileSync(join(game, ACES)));
const langArchive = readArchive(readFileSync(join(game, LANG)));
const charShared = sharedNames(charArchive);
const wpcost = decodeBlk(getFile(charArchive, 'config/wpcost.blk'), charShared);
const unittags = decodeBlk(getFile(charArchive, 'config/unittags.blk'), charShared);

const tagNames = new Set(unittags.blocks.map((block) => block.name));
const unitsCsv = parseCsv(textFile(langArchive, 'lang/units.csv'));
const countryCsv = parseCsv(textFile(langArchive, 'lang/_common_languages.csv'));
const EN_COL = Math.max(1, unitsCsv.header.indexOf('<English>'));
const ZH_COL = unitsCsv.header.indexOf('<Chinese>');
const HZH_COL = unitsCsv.header.indexOf('<HChinese>');
const WIDE = unitsCsv.header.length >= 4;

const vehicles = [];
const skipped = { noCountry: [], noClass: [], noUnitTags: [], noModel: [] };
for (const block of wpcost.blocks) {
  const id = block.name;
  const country = stringParam(block, 'country');
  const unitClass = stringParam(block, 'unitClass');
  if (!country || !country.startsWith('country_')) { skipped.noCountry.push(id); continue; }
  if (!unitClass || !BRANCH_OF_CLASS[unitClass]) { skipped.noClass.push(id); continue; }
  if (!tagNames.has(id)) { skipped.noUnitTags.push(id); continue; }
  const branch = BRANCH_OF_CLASS[unitClass];
  const modelPath = unitModelPath(id, branch);
  if (!modelPath) { skipped.noModel.push(id); continue; }
  vehicles.push({
    id, country, unitClass, branch, modelPath,
    rank: intParam(block, 'rank') ?? 1,
    mrank: intParam(block, 'economicRankHistorical') ?? intParam(block, 'economicRank') ?? 0,
    reserve: intParam(block, 'value') === 0
      && stringParam(block, 'gift') === undefined
      && stringParam(block, 'event') === undefined
      && intParam(block, 'costGold') === undefined,
    names: {
      shop: localizedName(id, '_shop'),
      full: localizedName(id, '_0'),
    },
  });
}
vehicles.sort((a, b) =>
  a.branch.localeCompare(b.branch)
  || compareClass(a.unitClass, b.unitClass)
  || a.rank - b.rank
  || a.mrank - b.mrank
  || a.id.localeCompare(b.id));

const treeVehicles = treeScope === 'reserve'
  ? (vehicles.filter((v) => v.country === 'country_usa' && v.reserve).length > 0
      ? vehicles.filter((v) => v.country === 'country_usa' && v.reserve)
      : vehicles.slice(0, 8))
  : vehicles;

const stats = {
  vehicles: vehicles.length,
  tree: treeVehicles.length,
  treeScope,
  branches: {},
  skipped: Object.fromEntries(Object.entries(skipped).map(([key, list]) => [key, list.length])),
  source: game,
  at: new Date().toISOString(),
};
for (const vehicle of vehicles) stats.branches[vehicle.branch] = (stats.branches[vehicle.branch] || 0) + 1;

if (args.dryRun) { console.log(JSON.stringify(stats, null, 2)); process.exit(0); }

writeText(join(out, 'client/packs', CHAR, 'config/shop.blk.patch.blk'), shopPatch(treeVehicles));
writeText(join(out, 'client/packs', CHAR, 'config/rank.blk.patch.blk'), rankPatch());
writePilotUnits(out);
writeText(join(out, 'client/packs', ACES, 'config/gui.blk.patch.blk'), guiFlagPatch());
writeText(join(out, 'client/packs', LANG, 'lang/_common_languages.csv.patch.csv'), countryCsvPatch());
writeText(join(out, 'client/packs', LANG, 'lang/menu.csv.patch.csv'), menuCsvPatch());

const flagSvg = readFileSync(fileURLToPath(new URL('../assets/flag-source.svg', import.meta.url)));
const flagPath = join(out, 'client/packs', ATLASES, FLAG_SLOT);
mkdirSync(dirname(flagPath), { recursive: true });
writeFileSync(flagPath, flagSvg);
// A file name the client indexes already; a brand new atlas entry never resolves for this tab.
rmSync(join(out, 'client/packs', ATLASES, 'gameuiskin/country_un.svg'), { force: true });

writeText(join(out, 'client/gui-patches/un-flag-icon/patch.jsonc'), JSON.stringify({
  id: 'united-action/flag-icon',
  title: 'Use the United Action flag for its country tab',
  features: [],
  variants: [{
    written_for: '2.61.0.66',
    file: 'scripts/slotbar/slotbarwidget.nut',
    edits: [{ find: 'find.nut', replace: 'replace.nut' }],
  }],
}, null, 2) + '\n');
writeText(join(out, 'client/gui-patches/un-flag-icon/find.nut'),
  '        countryIcon = getCountryIcon(this.customViewCountryData?[country].icon ?? country)\n');
writeText(join(out, 'client/gui-patches/un-flag-icon/replace.nut'),
  '        countryIcon = country == "country_un" ? "' + FLAG_ASSET + '" : getCountryIcon(this.customViewCountryData?[country].icon ?? country)\n');

writeText(join(out, 'client/gui-patches/flag-fallback/patch.jsonc'), JSON.stringify({
  id: 'united-action/flag-fallback',
  title: 'Seed the country flag preset so the branch always has an icon',
  features: [],
  variants: [{
    written_for: '2.61.0.66',
    file: 'scripts/options/countryflagspreset.nut',
    edits: [{ find: 'find.nut', replace: 'replace.nut' }],
  }],
}, null, 2) + '\n');
writeText(join(out, 'client/gui-patches/flag-fallback/find.nut'), '  countryFlagsPreset.clear()\n');
writeText(join(out, 'client/gui-patches/flag-fallback/replace.nut'),
  '  countryFlagsPreset.clear()\n  countryFlagsPreset["country_un"] <- "' + FLAG_ASSET + '"\n');

writeText(join(out, 'client/gui-patches/panel-menu/patch.jsonc'), JSON.stringify({
  id: 'united-action/panel-menu',
  title: 'Register the United Action panel button',
  features: [],
  variants: [{
    written_for: '2.61.0.66',
    file: 'scripts/mainmenu/topmenubuttonsconfigs.nut',
    edits: [{ find: 'find-import.nut', replace: 'replace-import.nut' }, { find: 'find-entry.nut', replace: 'replace-entry.nut' }],
  }],
}, null, 2) + '\n');
writeText(join(out, 'client/gui-patches/panel-menu/find-import.nut'),
  'from "%scripts/onlineShop/url.nut" import openUrlByObj\n');
writeText(join(out, 'client/gui-patches/panel-menu/replace-import.nut'),
  'from "%scripts/onlineShop/url.nut" import openUrlByObj, openUrl\n');
writeText(join(out, 'client/gui-patches/panel-menu/find-entry.nut'), '  DEBUG_PS4_SHOP_DATA = {\n');
writeText(join(out, 'client/gui-patches/panel-menu/replace-entry.nut'),
  '  UACT_PANEL = {\n'
  + '    text = @() "#mainmenu/unitedActionPanel"\n'
  + '    onClickFunc = @(_obj, _handler) openUrl("' + PANEL_URL + '", false, false)\n'
  + '    isHidden = @(...) !isInMenu.get()\n'
  + '  }\n'
  + '  DEBUG_PS4_SHOP_DATA = {\n');

// Presets, the slotbar and "assign to crew" all ask unit.canAssignToCrew(country), which compares
// the unit's own country with the crew's. A country_un crew holds vehicles from other nations, so
// the stock check rejects every assignment (the preset save then aborts with a client error).
writeText(join(out, 'client/gui-patches/un-crew-assign/patch.jsonc'), JSON.stringify({
  id: 'united-action/crew-assign',
  title: 'Let any owned vehicle join a United Action crew',
  features: [],
  variants: [{
    written_for: '2.61.0.66',
    file: 'scripts/unit/unit.nut',
    edits: [{ find: 'find.nut', replace: 'replace.nut' }],
  }],
}, null, 2) + '\n');
writeText(join(out, 'client/gui-patches/un-crew-assign/find.nut'),
  '  function canAssignToCrew(country) {\n'
  + '    return getUnitCountry(this) == country && this.canUseByPlayer()\n'
  + '  }\n');
writeText(join(out, 'client/gui-patches/un-crew-assign/replace.nut'),
  '  function canAssignToCrew(country) {\n'
  + '    if (country == "country_un")\n'
  + '      return this.canUseByPlayer()\n'
  + '    return getUnitCountry(this) == country && this.canUseByPlayer()\n'
  + '  }\n');

// A country the client never shipped can end up with an empty preset list, and the stock save
// then fires script_net_assert_once("attempt_save_not_valid_presets") - the "发生错误" dialog.
// Keep the branch quiet: save whatever exists, and never raise the assert for it.
writeText(join(out, 'client/gui-patches/un-preset-guard/patch.jsonc'), JSON.stringify({
  id: 'united-action/preset-guard',
  title: 'Do not abort the preset save for the United Action branch',
  features: [],
  variants: [{
    written_for: '2.61.0.66',
    file: 'scripts/slotbar/slotbarpresets.nut',
    edits: [{ find: 'find-empty.nut', replace: 'replace-empty.nut' }, { find: 'find-assert.nut', replace: 'replace-assert.nut' }],
  }],
}, null, 2) + '\n');
writeText(join(out, 'client/gui-patches/un-preset-guard/find-empty.nut'),
  '    if (presetsList.len() == 0)\n'
  + '      return false\n');
writeText(join(out, 'client/gui-patches/un-preset-guard/replace-empty.nut'),
  '    if (presetsList.len() == 0 && countryId != "country_un")\n'
  + '      return false\n');
writeText(join(out, 'client/gui-patches/un-preset-guard/find-assert.nut'),
  '  if (blk == null) {\n'
  + '    script_net_assert_once("attempt_save_not_valid_presets", "Attempt save not valid presets")\n'
  + '    return false\n'
  + '  }\n');
writeText(join(out, 'client/gui-patches/un-preset-guard/replace-assert.nut'),
  '  if (blk == null) {\n'
  + '    if (countryId == "country_un")\n'
  + '      return false\n'
  + '    script_net_assert_once("attempt_save_not_valid_presets", "Attempt save not valid presets")\n'
  + '    return false\n'
  + '  }\n');

writeText(join(out, 'client/gui-patches/panel-menu-sections/patch.jsonc'), JSON.stringify({
  id: 'united-action/panel-menu-sections',
  title: 'List the panel button in the help menu',
  features: [],
  variants: [{
    written_for: '2.61.0.66',
    file: 'scripts/mainmenu/topmenusectionsconfigs.nut',
    edits: [{ find: 'find.nut', replace: 'replace.nut' }],
  }],
}, null, 2) + '\n');
writeText(join(out, 'client/gui-patches/panel-menu-sections/find.nut'),
  '        buttonsList.SUPPORT\n        buttonsList.DEBUG_URL\n');
writeText(join(out, 'client/gui-patches/panel-menu-sections/replace.nut'),
  '        buttonsList.SUPPORT\n        buttonsList.UACT_PANEL\n        buttonsList.DEBUG_URL\n');

const atlases = readArchive(readFileSync(resolveAtlasesPath(game)));
const acesShared = sharedNames(acesArchive);

/** The silhouette the client itself uses for this unit, if the atlas has one. */
function ownIcon(id) {
  const base = ('gameuiskin/' + id + '_ico').toLowerCase();
  for (const ext of ['.svg', '.avif', '.png']) {
    const bytes = atlases.files.get(base + ext);
    if (bytes) return { ext, bytes };
  }
  return undefined;
}

/** Hidden units reuse a 3D model that a listed unit also uses; borrow that unit's icon. */
function modelOf(vehicle) {
  try {
    const doc = decodeBlk(acesArchive.files.get(vehicle.modelPath), acesShared);
    const param = doc.params.find((entry) => entry.name === 'model');
    return param && param.value.type === 'string' ? param.value.value : undefined;
  } catch {
    return undefined;
  }
}

const iconByModel = new Map();
const icons = { own: 0, model: 0, placeholder: 0 };
const pending = [];
for (const vehicle of vehicles) {
  const own = ownIcon(vehicle.id);
  if (own) {
    icons.own += 1;
    const model = modelOf(vehicle);
    if (model && !iconByModel.has(model)) iconByModel.set(model, own);
    pending.push({ vehicle, icon: own });
  } else {
    pending.push({ vehicle, icon: undefined });
  }
}
for (const entry of pending) {
  let icon = entry.icon;
  if (!icon) {
    const model = modelOf(entry.vehicle);
    if (model && iconByModel.has(model)) { icon = iconByModel.get(model); icons.model += 1; }
  }
  if (!icon) { icon = { ext: '.svg', bytes: Buffer.from(branchPlaceholder(entry.vehicle.branch)) }; icons.placeholder += 1; }
  const target = join(out, 'assets', 'icons', entry.vehicle.id.toLowerCase() + icon.ext);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, icon.bytes);
}
for (const unit of PILOT_UNITS) {
  const target = join(out, 'assets', 'icons', unit.id.toLowerCase() + '.svg');
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, branchPlaceholder(unit.branch));
  icons.placeholder += 1;
}
stats.icons = icons.own + icons.model + icons.placeholder;
stats.iconSources = icons;

const names = {};
for (const vehicle of vehicles) {
  const name = vehicle.names.shop || vehicle.names.full;
  if (name) names[vehicle.id] = name;
}
writeText(join(out, 'assets', 'names.json'), JSON.stringify(names));

const countries = {};
for (const [key, row] of countryCsv.rows) {
  if (!key.startsWith('country_')) continue;
  countries[key] = {
    en: clean(row[EN_COL]) || key,
    zh: clean((ZH_COL >= 0 ? row[ZH_COL] : '') || (HZH_COL >= 0 ? row[HZH_COL] : '')) || key,
  };
}
writeText(join(out, 'assets', 'countries.json'), JSON.stringify(countries));

console.log(JSON.stringify(stats, null, 2));

// ------------------------------------------------------------------ helpers


/** Replace the AI hull's inert movement blocks and params with the chassis ones. */

/**
 * role 'radar' takes the radar stack from the template and marks the unit as radar;
 * role 'launcher' keeps only weapons and drops every radar block, as the stock split SAM does.
 */
function mergePilotUnit(aiTree, chassisTree, speedOverride, role) {
  const merged = cloneBlock(aiTree, '');
  const movable = ['VehiclePhys', 'ShipPhys', 'PhysSys', 'controlDevices', 'cockpit', 'tank_crew'];
  for (const name of movable) {
    const source = findBlock(chassisTree, name);
    if (!source) continue;
    merged.blocks = merged.blocks.filter((block) => block.name !== name);
    merged.blocks.push(cloneBlock(source));
  }
  for (const name of RADAR_BLOCKS) {
    merged.blocks = merged.blocks.filter((block) => block.name !== name);
    if (role !== 'radar') continue;
    const source = findBlock(chassisTree, name);
    if (source) merged.blocks.push(cloneBlock(source));
  }
  setParam(merged, 'onRadarAs', { type: 'string', value: role === 'radar' ? 'radar' : 'sam' });
  for (const name of CHASSIS_PARAMS) {
    const param = chassisTree.params.find((entry) => entry.name === name);
    if (param) setParam(merged, name, { ...param.value });
  }
  // Trailer-mounted systems stay put; only self-propelled hulls take the chassis speed.
  if (typeof speedOverride === 'number') {
    setParam(merged, 'maxFwdSpeed', { type: 'real', value: speedOverride });
    setParam(merged, 'maxRevSpeed', { type: 'real', value: speedOverride });
  }
  return merged;
}

function writePilotUnits(out) {
  const acesShared = sharedNames(acesArchive);
  for (const unit of PILOT_UNITS) {
    const chassisFolder = unit.chassis.startsWith('ussr_destroyer') || unit.folder === 'ships' ? 'ships/' : 'tankmodels/';
    const aiDoc = decodeBlk(getFile(acesArchive, 'gamedata/units/' + unit.ai + '.blk'), acesShared);
    const chassisDoc = decodeBlk(getFile(acesArchive, 'gamedata/units/' + chassisFolder + unit.chassis + '.blk'), acesShared);
    writeText(join(out, 'client/packs', ACES, 'gamedata/units', unit.folder, unit.id + '.blk'),
      formatBlkText(mergePilotUnit(aiDoc, chassisDoc, unit.speed, unit.role)));
  }
  writeText(join(out, 'client/packs', ACES, 'gamedata/units/unitslist.blk.patch.blk'),
    ['// Register the rewritten unit files: the client indexes units through this list.']
      .concat(PILOT_UNITS.map((unit) => 'unitBlk:t = "' + unit.folder + '/' + unit.id + '.blk"'))
      .join('\n') + '\n');

  const cost = ['// Economy entries: cloned from a playable unit of the same nation.'];
  for (const unit of PILOT_UNITS) {
    cost.push('"@clone:' + unit.clone + '->' + unit.id + '" {');
    cost.push('  country:t = "' + unit.country + '"');
    cost.push('  unitClass:t = "' + unit.unitClass + '"');
    cost.push('  rank:i = ' + unit.rank);
    cost.push('  economicRank:i = ' + unit.rank);
    cost.push('  reqAir:t = ""');
    cost.push('}');
  }
  writeText(join(out, 'client/packs', CHAR, 'config/wpcost.blk.patch.blk'), cost.join('\n') + '\n');

  const tags = ['// Unit tags for the rewritten units.'];
  for (const unit of PILOT_UNITS) tags.push('"@clone:' + unit.tags + '->' + unit.id + '" {}');
  writeText(join(out, 'client/packs', CHAR, 'config/unittags.blk.patch.blk'), tags.join('\n') + '\n');

  const names = ['"<ID|readonly|noverify>";"<English>";"<Chinese>";"<HChinese>"'];
  for (const unit of PILOT_UNITS) {
    const { en, zh } = unit.names;
    for (const suffix of ['_shop', '_0', '_1', '_2']) names.push('"' + unit.id + suffix + '";"' + en + '";"' + zh + '";"' + zh + '"');
  }
  writeText(join(out, 'client/packs', LANG, 'lang/units.csv.patch.csv'), names.join('\n') + '\n');
}

function rankPatch() {
  const lines = [
    '// Rank gate table and country list entries for the branch: a country missing from either is a',
    '// null lookup the shop walks into when the branch is opened.',
    '"@override:needBuyToOpenNextInEra" {',
    '  "@clone:country_usa->country_un" {}',
    '}',
    '"@override:country" {',
    '  c:t = "country_un"',
    '}',
    '// Crew slot prices beyond the stock table (slot0..slot10), so a line-up larger than 11 slots',
    '// still has a price entry the client can look up. united-action.config.json controls how many',
    '// slots the branch actually uses (1..100, hard cap 100).',
    '"@override:crew_slots" {',
  ];
  for (let i = 11; i <= 100; i += 1) {
    lines.push('  "@clone:slot' + (i - 1) + '->slot' + i + '" {}');
  }
  lines.push('}');
  return lines.join('\n') + '\n';
}

function shopPatch(list) {
  const lines = [
    '// United Action branch: stock vehicles re-listed under a new top-level country block.',
    '// Generated by tools/generate.mjs.',
    'country_un {',
  ];
  const byBranch = new Map();
  for (const vehicle of list) {
    if (!byBranch.has(vehicle.branch)) byBranch.set(vehicle.branch, []);
    byBranch.get(vehicle.branch).push(vehicle);
  }
  for (const branch of BRANCH_ORDER) {
    const entries = byBranch.get(branch) ?? [];
    const pilots = PILOT_UNITS.filter((unit) => unit.branch === branch);
    if (!entries.length && !pilots.length) continue;
    // One block per branch: a second 'army { }' / 'ships { }' would make the client list the tab twice.
    lines.push('  ' + branch + ' {');
    const byClass = new Map();
    for (const vehicle of entries) {
      if (!byClass.has(vehicle.unitClass)) byClass.set(vehicle.unitClass, []);
      byClass.get(vehicle.unitClass).push(vehicle);
    }
    for (const className of [...byClass.keys()].sort(compareClass)) {
      lines.push('    range {');
      for (const vehicle of byClass.get(className)) {
        lines.push('      ' + vehicle.id + ' {');
        lines.push('        rank:i = ' + vehicle.rank);
        lines.push('        reqAir:t = ""');
        lines.push('      }');
      }
      lines.push('    }');
    }
    // A pilot sits in its own range block: the tree derives an era from the block, and mixing
    // it into a stock range of another rank hides it.
    for (const unit of pilots) {
      lines.push('    range {');
      lines.push('      ' + unit.id + ' {');
      lines.push('        rank:i = ' + unit.rank);
      lines.push('        reqAir:t = ""');
      lines.push('      }');
      lines.push('    }');
    }
    lines.push('  }');
  }
  lines.push('}');
  return lines.join('\n') + '\n';
}

function guiFlagPatch() {
  return [
    '// Register the United Action flag in the texture preset table used for country icons.',
    '"@override:texture_presets" {',
    '  "@override:default" {',
    '    country_un:t = "' + FLAG_ASSET + '"',
    '  }',
    '}',
    '',
  ].join('\n');
}

function menuCsvPatch() {
  const header = WIDE
    ? '"<ID|readonly|noverify>";"<English>";"<Chinese>";"<HChinese>"'
    : '"<ID|readonly|noverify>";"<English>";"<Chinese>"';
  const row = WIDE
    ? ['"mainmenu/unitedActionPanel"', '"United Action Panel"', '"联合行动面板"', '"聯合行動面板"']
    : ['"mainmenu/unitedActionPanel"', '"United Action Panel"', '"联合行动面板"'];
  return header + '\n' + row.join(';') + '\n';
}

function countryCsvPatch() {
  const header = WIDE
    ? '"<ID|readonly|noverify>";"<English>";"<Chinese>";"<HChinese>"'
    : '"<ID|readonly|noverify>";"<English>";"<Chinese>"';
  const row = WIDE
    ? ['"country_un"', '"United Action"', '"联合行动"', '"聯合行動"']
    : ['"country_un"', '"United Action"', '"联合行动"'];
  return header + '\n' + row.join(';') + '\n';
}

/** Neutral silhouette for units the atlas has no art for at all. */
function branchPlaceholder(branch) {
  const shape = {
    army: '<rect x="14" y="34" width="72" height="14" rx="3"/><rect x="30" y="24" width="34" height="12" rx="3"/><rect x="60" y="14" width="6" height="12"/>',
    aviation: '<path d="M50 14 82 52H58l-8-12-8 12H18z"/>',
    helicopters: '<ellipse cx="50" cy="36" rx="10" ry="18"/><rect x="26" y="14" width="48" height="4" rx="2"/><rect x="48" y="4" width="4" height="12"/>',
    ships: '<path d="M12 40h76l-10 12H22z"/><rect x="34" y="24" width="20" height="14"/><rect x="48" y="12" width="4" height="14"/>',
    boats: '<path d="M18 42h64l-9 10H27z"/><rect x="42" y="30" width="14" height="10"/>',
  }[branch] || '<circle cx="50" cy="50" r="18"/>';
  return '<svg width="100" height="100" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">'
    + '<g fill="#55657a">' + shape + '</g></svg>\n';
}

function compareClass(a, b) {
  const ia = CLASS_ORDER.indexOf(a);
  const ib = CLASS_ORDER.indexOf(b);
  return (ia < 0 ? CLASS_ORDER.length : ia) - (ib < 0 ? CLASS_ORDER.length : ib);
}

function unitModelPath(id, branch) {
  const type = branch === 'army' ? 'tank' : branch === 'aviation' ? 'aircraft' : branch === 'helicopters' ? 'helicopter' : branch === 'ships' ? 'ship' : 'boat';
  const name = id.toLowerCase() + '.blk';
  for (const folder of UNIT_FOLDERS[type] ?? []) {
    const path = folder + name;
    if (acesArchive.files.has(path)) return path;
  }
  return undefined;
}

function resolveGame(input) {
  const stock = join(input, 'wtoffline', 'stock');
  if (existsSync(join(stock, 'char.vromfs.bin'))) return stock;
  if (existsSync(join(input, 'char.vromfs.bin'))) return input;
  throw new Error('no char.vromfs.bin under ' + input + ' or ' + stock);
}

function resolveAtlasesPath(base) {
  const candidates = [base, join(base, '..'), join(base, '..', '..')].map((dir) => join(dir, ATLASES));
  const found = candidates.find((path) => existsSync(path));
  if (!found) throw new Error('cannot find ' + ATLASES + ' near ' + base);
  return found;
}

function sharedNames(archive) {
  const dictionary = [...archive.files.entries()].find(([path]) => path.endsWith('.dict'))?.[1];
  const names = archive.files.has(NAME_MAP_PATH) ? parseSharedNameMap(getFile(archive, NAME_MAP_PATH), dictionary).names : [];
  return { names, dictionary };
}

function textFile(archive, path) {
  const file = archive.files.get(path);
  if (!file) throw new Error('the lang pack has no ' + path);
  return Buffer.from(file).toString('utf8');
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/);
  const rows = new Map();
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || !line.startsWith('"')) continue;
    const semi = line.indexOf(';');
    if (semi <= 2) continue;
    rows.set(line.slice(1, semi - 1), splitCsvLine(line));
  }
  return { header: splitCsvLine(lines[0] || ''), rows };
}

function splitCsvLine(line) {
  const fields = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { current += '"'; i += 1; } else quoted = !quoted;
    } else if (ch === ';' && !quoted) { fields.push(current); current = ''; }
    else current += ch;
  }
  fields.push(current);
  return fields;
}

/** Gaijin prefixes shared vehicle names with U+2417 (nation glyph) and hides U+200B in some rows. */
function stripGlyphs(value) { return String(value ?? '').replace(/[\u2417\u200b]/g, '').trim(); }

function clean(value) { return stripGlyphs(value); }

function localizedName(id, suffix) {
  const row = unitsCsv.rows.get(id + suffix);
  if (!row) return undefined;
  const en = clean(row[EN_COL]) || id;
  const zh = clean((ZH_COL >= 0 ? row[ZH_COL] : '') || (HZH_COL >= 0 ? row[HZH_COL] : '')) || en;
  return { en, zh };
}

function intParam(block, name) {
  const param = block.params.find((entry) => entry.name === name);
  return param && param.value.type === 'int' ? param.value.value : undefined;
}

function stringParam(block, name) {
  const param = block.params.find((entry) => entry.name === name);
  return param && param.value.type === 'string' ? param.value.value : undefined;
}

function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

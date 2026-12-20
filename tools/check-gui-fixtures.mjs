#!/usr/bin/env node
/**
 * Check the GUI script patches against tools/fixtures/gui-patches.json.
 *
 *   node tools/check-gui-fixtures.mjs                     fixtures only - no game files, runs in CI
 *   node tools/check-gui-fixtures.mjs --game "<client>"  also prove this client is the recorded build
 *   node tools/check-gui-fixtures.mjs --mod "<mod dir>"  check another checkout
 *
 * Offline it can only compare our own files with the recorded fingerprints: the game scripts are
 * not in this repository, so "does the fragment still occur in the stock text" needs a client and
 * lives in "node tools/self-check.mjs --game <client>". What the offline part does catch - the gap
 * the audit found in CI - is a fragment edited without re-verifying it, a patch folder without a
 * fingerprint, and a patch that names a build the fragments never saw.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getFile, readArchive } from './lib/vromfs/src/index.ts';
import { patchFolders, readPatch } from './lib/gui-patches.mjs';
import { parseJsonc } from './lib/jsonc.mjs';

const toolsDir = dirname(fileURLToPath(import.meta.url));
const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const token = process.argv[i];
  if (!token.startsWith('--')) continue;
  const eq = token.indexOf('=');
  if (eq >= 0) args.set(token.slice(0, eq), token.slice(eq + 1));
  else if (i + 1 < process.argv.length) args.set(token, process.argv[(i += 1)]);
}
const modDir = resolve(args.get('--mod') ?? join(toolsDir, '..'));
const gameArg = args.get('--game');
const fixturePath = join(modDir, 'tools', 'fixtures', 'gui-patches.json');

const problems = [];
const report = (ok, label, detail) => {
  console.log((ok ? '  ok   ' : '  FAIL ') + label + (detail ? ' :: ' + detail : ''));
  if (!ok) problems.push(label);
};

if (!existsSync(fixturePath)) {
  console.log('  FAIL no fixture :: ' + fixturePath);
  console.log('  run: node tools/record-gui-fixtures.mjs --game "<client>" --build "<version>"');
  process.exit(1);
}
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const fragmentTexts = new Map();
const usedFragments = new Set();

const knownBuilds = Array.isArray(fixture.builds) && fixture.builds.length > 0
  ? fixture.builds
  : [fixture.build];

const patchesRoot = join(modDir, 'client', 'gui-patches');
const folders = patchFolders(patchesRoot);
report(folders.length > 0, 'gui patch folders found', folders.join(','));

const patchList = [];
for (const folder of folders) {
  const patch = readPatch(patchesRoot, folder);
  patchList.push(patch);
  const builds = patch.variants.map((variant) => variant.writtenFor).join(',');
  report(patch.variants.length > 0 && patch.variants.every((variant) => knownBuilds.includes(variant.writtenFor)),
    'patch ' + folder + ' declares recorded build(s) ' + knownBuilds.join(','), builds);
  for (const variant of patch.variants) {
    for (const edit of variant.edits) {
      const key = folder + '/' + edit.findName;
      fragmentTexts.set(key, edit.find);
      usedFragments.add(key);
      const recorded = fixture.fragments[key];
      if (!recorded) {
        report(false, 'fragment ' + key + ' has a fingerprint', 'no entry in the fixture');
        continue;
      }
      report(recorded.bytes === Buffer.byteLength(edit.find, 'utf8') && recorded.sha256 === sha256(edit.find),
        'fragment ' + key + ' is the verified text', recorded.sha256);
      report(typeof recorded.script === 'string' && fixture.scripts[recorded.script] !== undefined,
        'fragment ' + key + ' names a fingerprinted script', recorded.script);
      report(edit.replace !== '', 'replace fragment ' + folder + '/' + edit.replaceName + ' is not empty');
    }
  }
}

const stale = Object.keys(fixture.fragments).filter((key) => !usedFragments.has(key));
report(stale.length === 0, 'no stale fragment fingerprints', stale.join(','));

const manifest = parseJsonc(readFileSync(join(modDir, 'mod.jsonc'), 'utf8'));
const gameVersions = Array.isArray(manifest.game_versions) ? manifest.game_versions : [];
for (const targetBuild of knownBuilds) {
  const covered = gameVersions.some((version) => (String(version).endsWith('*')
    ? targetBuild.startsWith(String(version).slice(0, -1))
    : version === targetBuild));
  report(covered, 'mod.jsonc game_versions covers ' + targetBuild, gameVersions.join(','));
}

if (gameArg) {
  const game = resolveClient(gameArg);
  const archive = readArchive(readFileSync(join(game, 'gui.vromfs.bin')));
  const texts = new Map();
  for (const [path, recorded] of Object.entries(fixture.scripts)) {
    if (!archive.files.has(path)) continue;
    const bytes = Buffer.from(getFile(archive, path));
    const text = bytes.toString('utf8').replace(/\r\n/g, '\n');
    texts.set(path, text);
    const digest = sha256(Buffer.from(bytes));
    const expectedBuild = recorded.build ?? fixture.build;
    if (recorded.build === undefined || recorded.build === fixture.build) {
      report(bytes.length === recorded.bytes && digest === recorded.sha256,
        'client ' + path + ' is the recorded ' + expectedBuild + ' file', digest);
    }
  }
  for (const patch of patchList) {
    let matched = false;
    for (const variant of patch.variants) {
      const text = texts.get(variant.file);
      if (text === undefined) continue;
      if (variant.edits.every((edit) => count(text, edit.find) === 1)) {
        matched = true;
        for (const edit of variant.edits) {
          const key = patch.folder + '/' + edit.findName;
          const recorded = fixture.fragments[key];
          const line = text.slice(0, text.indexOf(edit.find)).split('\n').length;
          report(true, 'fragment ' + key + ' matches ' + variant.file + ' at line ' + line,
            'variant=' + variant.writtenFor + (recorded ? ' recordedLine=' + recorded.line : ''));
        }
        break;
      }
    }
    report(matched, 'patch ' + patch.folder + ' matches this client');
  }
}

if (problems.length > 0) {
  console.log('\n' + problems.length + ' problem(s)');
  process.exit(1);
}
console.log('\ngui fixtures passed');

/** A client folder or its wtoffline/stock copy, like generate.mjs and self-check.mjs resolve it. */
function resolveClient(input) {
  const stock = join(input, 'wtoffline', 'stock');
  if (existsSync(join(stock, 'gui.vromfs.bin'))) return stock;
  if (existsSync(join(input, 'gui.vromfs.bin'))) return input;
  throw new Error('no gui.vromfs.bin under ' + input + ' or ' + stock);
}

function sha256(bytes) {
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

function count(haystack, needle) {
  if (needle === '') return 0;
  let total = 0;
  let at = haystack.indexOf(needle);
  while (at >= 0) {
    total += 1;
    at = haystack.indexOf(needle, at + needle.length);
  }
  return total;
}

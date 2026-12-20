#!/usr/bin/env node
/**
 * Record the GUI patch fragment fingerprints from a client's gui.vromfs.bin.
 *
 * Run it only after `node tools/self-check.mjs --game "<client>"` has reported that every
 * fragment matches, and pass the build the client really is (`--build 2.61.0.67`). The fixture
 * is what lets CI check the fragments without any game files, so its build label has to come
 * from the person who verified the client, never from the patch files themselves.
 *
 *   node tools/record-gui-fixtures.mjs --game "/mnt/f/WTOffline" --build 2.61.0.67
 *   node tools/record-gui-fixtures.mjs --game "F:\\WTOffline" --build 2.61.0.67 --out tools/fixtures/gui-patches.json
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getFile, readArchive } from './lib/vromfs/src/index.ts';
import { patchFolders, readPatch } from './lib/gui-patches.mjs';

const modDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const token = process.argv[i];
  if (!token.startsWith('--')) continue;
  const eq = token.indexOf('=');
  if (eq >= 0) args.set(token.slice(0, eq), token.slice(eq + 1));
  else if (i + 1 < process.argv.length) args.set(token, process.argv[(i += 1)]);
}
const gameArg = args.get('--game');
const build = args.get('--build');
const out = resolve(modDir, args.get('--out') ?? 'tools/fixtures/gui-patches.json');
if (!gameArg || !build) {
  console.error('usage: node tools/record-gui-fixtures.mjs --game "<client or stock dir>" --build "<version>" [--out <file>]');
  process.exit(2);
}

const game = resolveClient(gameArg);
const archive = readArchive(readFileSync(join(game, 'gui.vromfs.bin')));
const scripts = {};
const fragments = {};

for (const folder of patchFolders(join(modDir, 'client', 'gui-patches'))) {
  const patch = readPatch(join(modDir, 'client', 'gui-patches'), folder);
  for (const variant of patch.variants) {
    if (!archive.files.has(variant.file)) {
      throw new Error(folder + ': the client has no ' + variant.file);
    }
    const bytes = Buffer.from(getFile(archive, variant.file));
    const text = bytes.toString('utf8').replace(/\r\n/g, '\n');
    scripts[variant.file] = { bytes: bytes.length, lines: text.split('\n').length, sha256: sha256(bytes) };
    for (const edit of variant.edits) {
      const occurrences = count(text, edit.find);
      if (occurrences !== 1) {
        throw new Error(folder + '/' + edit.findName + ': the stock text appears ' + occurrences + ' times in ' + variant.file);
      }
      const at = text.indexOf(edit.find);
      const line = text.slice(0, at).split('\n').length;
      fragments[folder + '/' + edit.findName] = {
        script: variant.file,
        bytes: Buffer.byteLength(edit.find, 'utf8'),
        sha256: sha256(Buffer.from(edit.find, 'utf8')),
        line,
        occurrences,
      };
    }
  }
}

if (Object.keys(fragments).length === 0) throw new Error('no GUI patch fragment was read');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({
  build,
  recorded_from: 'gui.vromfs.bin of a ' + build + ' client (read-only)',
  recorded_by: 'node tools/record-gui-fixtures.mjs',
  scripts,
  fragments,
}, null, 2) + '\n');
console.log('recorded ' + Object.keys(fragments).length + ' fragments of ' + Object.keys(scripts).length +
  ' scripts against ' + build + ' -> ' + out);

/** A client folder or its wtoffline/stock copy, the same way generate.mjs and self-check.mjs find it. */
function resolveClient(input) {
  const stock = join(input, 'wtoffline', 'stock');
  if (existsSync(join(stock, 'gui.vromfs.bin'))) return stock;
  if (existsSync(join(input, 'gui.vromfs.bin'))) return input;
  throw new Error('no gui.vromfs.bin under ' + input + ' or ' + stock);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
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

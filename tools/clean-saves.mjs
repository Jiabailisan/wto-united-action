#!/usr/bin/env node
/**
 * Remove the United Action crew slots from local saves (run after uninstalling the mod).
 *   node tools/clean-saves.mjs --data "<WTOffline data folder>"
 */
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeBlk, encodeBlk, ensureBlock, findBlock } from './lib/blk/src/index.ts';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const token = process.argv[i];
  if (!token.startsWith('--')) continue;
  const eq = token.indexOf('=');
  if (eq >= 0) args.set(token.slice(0, eq), token.slice(eq + 1));
  else if (i + 1 < process.argv.length) args.set(token, process.argv[(i += 1)]);
}
const data = args.get('--data');
if (!data) {
  console.error('usage: node tools/clean-saves.mjs --data "<data folder>"');
  process.exit(2);
}

const countryOf = (crew) => {
  const param = crew.params.find((entry) => entry.name === 'country');
  return param && param.value.type === 'string' ? String(param.value.value ?? '') : '';
};

const crewIdOf = (crew) => {
  const m = /^c(\d+)$/.exec(crew.name);
  return m ? Number(m[1]) : -1;
};

function writeAtomic(path, bytes) {
  const tmp = path + '.' + process.pid + '.tmp';
  try {
    writeFileSync(tmp, bytes);
    renameSync(tmp, path);
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* ignore */ }
    throw err;
  }
}

let profiles = 0;
let removed = 0;
let vacated = 0;
const savesDir = join(data, 'saves');
if (!existsSync(savesDir)) {
  console.log('no saves folder found at ' + savesDir + ', nothing to clean');
  process.exit(0);
}
for (const entry of readdirSync(savesDir)) {
  const path = join(savesDir, entry, 'profile.blk');
  let stat;
  try { stat = statSync(path); } catch { continue; }
  if (!stat.isFile()) continue;
  const profile = decodeBlk(readFileSync(path));

  // Highest crew index belonging to any non-UN country: UN crews below this index must remain as
  // vacant stubs in wtoClosedCrews so the native c0..cN crew vector stays contiguous.
  let maxOtherId = -1;
  for (const group of ['crews', 'wtoClosedCrews']) {
    const block = findBlock(profile, group);
    if (!block) continue;
    for (const crew of block.blocks) {
      if (countryOf(crew) !== 'country_un') {
        const id = crewIdOf(crew);
        if (id > maxOtherId) maxOtherId = id;
      }
    }
  }

  let dropped = 0;
  let stubbed = 0;
  const toStub = [];
  for (const group of ['crews', 'wtoClosedCrews']) {
    const block = findBlock(profile, group);
    if (!block) continue;
    const keep = [];
    for (const crew of block.blocks) {
      if (countryOf(crew) !== 'country_un') {
        keep.push(crew);
        continue;
      }
      const id = crewIdOf(crew);
      if (id >= 0 && id < maxOtherId) {
        toStub.push({
          name: crew.name,
          params: [{ name: 'country', value: { type: 'string', value: '' } }],
          blocks: [{ name: 'aircrafts', params: [], blocks: [] }],
        });
        stubbed += 1;
      } else {
        dropped += 1;
      }
    }
    block.blocks = keep;
  }
  if (toStub.length > 0) {
    const closed = ensureBlock(profile, 'wtoClosedCrews');
    for (const stub of toStub) {
      if (!closed.blocks.some((b) => b.name === stub.name)) closed.blocks.push(stub);
    }
  }
  if (dropped === 0 && stubbed === 0) continue;
  if (!existsSync(path + '.bak')) copyFileSync(path, path + '.bak');
  writeAtomic(path, encodeBlk(profile));
  profiles += 1;
  removed += dropped;
  vacated += stubbed;
}
console.log('cleaned ' + profiles + ' profile(s), removed ' + removed + ' crew slot(s), vacated ' + vacated + ' interior slot(s)');

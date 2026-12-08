#!/usr/bin/env node
/**
 * Remove the United Action crew slots from local saves (run after uninstalling the mod).
 *   node tools/clean-saves.mjs --data "<WTOffline data folder>"
 */
import { copyFileSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeBlk, encodeBlk, findBlock } from './lib/blk/src/index.ts';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const data = args.get('--data');
if (!data) {
  console.error('usage: node tools/clean-saves.mjs --data "<data folder>"');
  process.exit(2);
}

const countryOf = (crew) => {
  const param = crew.params.find((entry) => entry.name === 'country');
  return param && param.value.type === 'string' ? String(param.value.value ?? '') : '';
};

let profiles = 0;
let removed = 0;
for (const entry of readdirSync(join(data, 'saves'))) {
  const path = join(data, 'saves', entry, 'profile.blk');
  let stat;
  try { stat = statSync(path); } catch { continue; }
  if (!stat.isFile()) continue;
  const profile = decodeBlk(readFileSync(path));
  let dropped = 0;
  for (const group of ['crews', 'wtoClosedCrews']) {
    const block = findBlock(profile, group);
    if (!block) continue;
    const keep = block.blocks.filter((crew) => countryOf(crew) !== 'country_un');
    dropped += block.blocks.length - keep.length;
    block.blocks = keep;
  }
  if (dropped === 0) continue;
  copyFileSync(path, path + '.bak');
  writeFileSync(path, encodeBlk(profile));
  profiles += 1;
  removed += dropped;
}
console.log('cleaned ' + profiles + ' profile(s), removed ' + removed + ' crew slot(s)');

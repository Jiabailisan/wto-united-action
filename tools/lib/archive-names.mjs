/**
 * Shared name map of a client data pack, for the vendored BLK readers.
 *
 * A pack stores its zstd dictionary as a `.dict` file and its name table at NAME_MAP_PATH;
 * both tools/generate.mjs and tools/self-check.mjs decode BLK out of the same packs, so the
 * lookup lives here instead of being copied into each script.
 */
import { getFile, NAME_MAP_PATH } from './vromfs/src/index.ts';
import { parseSharedNameMap } from './blk/src/index.ts';

export function sharedNames(archive) {
  const dictionary = [...archive.files.entries()].find(([path]) => path.endsWith('.dict'))?.[1];
  const names = archive.files.has(NAME_MAP_PATH) ? parseSharedNameMap(getFile(archive, NAME_MAP_PATH), dictionary).names : [];
  return { names, dictionary };
}

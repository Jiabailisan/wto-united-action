/**
 * Reading client/gui-patches/ the way the patcher reads it (packages/patcher/src/gui-patch-definition.ts),
 * so the fixture tooling checks the same text the game build will get.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseJsonc } from './jsonc.mjs';

const PATCH_FILE = 'patch.jsonc';

/** Every patch folder (one that holds a patch.jsonc) under root, sorted by folder name. */
export function patchFolders(root) {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isFile(join(root, entry.name, PATCH_FILE)))
    .map((entry) => entry.name)
    .sort();
}

/** One patch definition with the fragment text of every edit already read. */
export function readPatch(root, folder) {
  const directory = join(root, folder);
  const raw = parseJsonc(readFileSync(join(directory, PATCH_FILE), 'utf8'));
  const variants = [];
  for (const variant of raw.variants ?? []) {
    const edits = [];
    for (const edit of variant.edits ?? []) {
      edits.push({
        findName: String(edit.find),
        find: fragmentText(directory, edit.find),
        replaceName: String(edit.replace),
        replace: fragmentText(directory, edit.replace),
      });
    }
    variants.push({ writtenFor: String(variant.written_for ?? ''), file: String(variant.file ?? ''), edits });
  }
  return { folder, id: String(raw.id ?? ''), title: String(raw.title ?? ''), variants };
}

/**
 * Fragment text as the patcher reads it: `\n` line endings, no leading byte order mark, and
 * without the file's one terminating newline (that newline is not part of the fragment).
 */
export function fragmentText(directory, name) {
  const text = readFileSync(join(directory, name), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  return text.endsWith('\n') ? text.slice(0, -1) : text;
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

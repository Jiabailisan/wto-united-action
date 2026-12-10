/**
 * JSONC: the JSON dialect the patcher reads patch.jsonc in - `//` and block comments, and
 * trailing commas. Deliberately small: the two GUI fixture tools only need to read those
 * definitions, and this repo has no dependencies by design.
 */

export function parseJsonc(text) {
  return JSON.parse(withoutTrailingCommas(stripComments(text)));
}

/** The document with every comment removed; string literals are left untouched. */
export function stripComments(text) {
  let out = '';
  let index = 0;
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;
  while (index < text.length) {
    const ch = text[index];
    const next = index + 1 < text.length ? text[index + 1] : '';
    if (inLineComment) {
      if (ch === '\n') { inLineComment = false; out += ch; }
      index += 1;
    } else if (inBlockComment) {
      if (ch === '*' && next === '/') { inBlockComment = false; index += 2; } else index += 1;
    } else if (inString) {
      out += ch;
      if (ch === '\\') { out += next; index += 2; continue; }
      if (ch === '"') inString = false;
      index += 1;
    } else if (ch === '"') {
      inString = true;
      out += ch;
      index += 1;
    } else if (ch === '/' && next === '/') {
      inLineComment = true;
      index += 2;
    } else if (ch === '/' && next === '*') {
      inBlockComment = true;
      index += 2;
    } else {
      out += ch;
      index += 1;
    }
  }
  return out;
}

/** Drop commas that end up in front of a closing brace or bracket, as JSONC allows. */
function withoutTrailingCommas(text) {
  let out = '';
  let inString = false;
  let commaAt = -1;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (inString) {
      out += ch;
      if (ch === '\\') { out += text[index + 1] ?? ''; index += 1; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (ch === ',') { commaAt = out.length; out += ch; continue; }
    if (ch === '}' || ch === ']') {
      if (commaAt >= 0 && out.slice(commaAt + 1).trim() === '') out = out.slice(0, commaAt);
      commaAt = -1;
      out += ch;
      continue;
    }
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') commaAt = -1;
    out += ch;
  }
  return out;
}

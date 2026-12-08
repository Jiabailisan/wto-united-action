/**
 * Names and string values: bytes in the file, JavaScript strings in memory.
 *
 * BLK text is UTF-8, but the engine treats it as plain bytes and never checks it, and some
 * stock data is not valid UTF-8: the shared name map of 2.61.0.37 mis.vromfs.bin holds 3
 * such names among 103183 (mission-trigger comments whose first byte is damaged). Rejecting
 * them would make the whole pack unreadable, and replacing them would change the bytes.
 *
 * So invalid bytes are kept with the "surrogateescape" scheme (Python, PEP 383): each byte
 * that is not part of a valid UTF-8 sequence becomes the lone low surrogate U+DC00 + byte,
 * and encoding turns such a lone surrogate back into that byte. Valid UTF-8 can never
 * produce a lone surrogate, so the mapping is unambiguous and a document read and written
 * back keeps every byte.
 */

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
const utf8Encoder = new TextEncoder();

const ESCAPE_BASE = 0xdc00;
/** Only bytes 0x80..0xFF can be invalid; ASCII always decodes. */
const ESCAPE_FIRST = ESCAPE_BASE + 0x80;
const ESCAPE_LAST = ESCAPE_BASE + 0xff;

export function decodeText(bytes: Uint8Array): string {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return decodeWithEscapes(bytes);
  }
}

export function encodeText(text: string): Uint8Array {
  if (!hasEscapes(text)) return utf8Encoder.encode(text);
  const parts: Uint8Array[] = [];
  let runStart = 0;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (!isEscape(text, i, unit)) continue;
    if (i > runStart) parts.push(utf8Encoder.encode(text.slice(runStart, i)));
    parts.push(Uint8Array.of(unit - ESCAPE_BASE));
    runStart = i + 1;
  }
  if (runStart < text.length) parts.push(utf8Encoder.encode(text.slice(runStart)));
  return concat(parts);
}

function decodeWithEscapes(bytes: Uint8Array): string {
  let text = '';
  let i = 0;
  while (i < bytes.length) {
    const length = sequenceLength(bytes[i]!);
    const sequence = length > 0 && i + length <= bytes.length ? decodeSequence(bytes.subarray(i, i + length)) : undefined;
    if (sequence === undefined) {
      text += String.fromCharCode(ESCAPE_BASE + bytes[i]!);
      i += 1;
    } else {
      text += sequence;
      i += length;
    }
  }
  return text;
}

/** Length of the UTF-8 sequence a lead byte announces; 0 when it cannot start one. */
function sequenceLength(lead: number): number {
  if (lead < 0x80) return 1;
  if (lead >= 0xc2 && lead <= 0xdf) return 2;
  if (lead >= 0xe0 && lead <= 0xef) return 3;
  if (lead >= 0xf0 && lead <= 0xf4) return 4;
  return 0;
}

/** The one character a candidate sequence encodes, or undefined when it is not valid UTF-8. */
function decodeSequence(candidate: Uint8Array): string | undefined {
  try {
    return strictUtf8.decode(candidate);
  } catch {
    return undefined;
  }
}

function hasEscapes(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (isEscape(text, i, text.charCodeAt(i))) return true;
  }
  return false;
}

/** A low surrogate in the escape range that does not complete a surrogate pair. */
function isEscape(text: string, index: number, unit: number): boolean {
  if (unit < ESCAPE_FIRST || unit > ESCAPE_LAST) return false;
  const previous = index > 0 ? text.charCodeAt(index - 1) : 0;
  return !(previous >= 0xd800 && previous <= 0xdbff);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/**
 * The name table: every block and parameter name of a document, referenced by index.
 *
 * Layout (DagorEngine blk_serialize.cpp, dblk::write_names_base / read_names_base):
 *   varUint count
 *   varUint total byte size of the names            (only when count > 0)
 *   names, each UTF-8 and NUL-terminated (invalid bytes kept, text-bytes.ts)
 */
import { BlkFormatError } from '../errors.ts';
import type { ByteReader } from './byte-reader.ts';
import type { ByteWriter } from './byte-writer.ts';
import { decodeText, encodeText } from './text-bytes.ts';

export function readNameTable(reader: ByteReader): string[] {
  const count = reader.varUint();
  if (count === 0) return [];
  const size = reader.varUint();
  if (count > size) throw new BlkFormatError(`name table claims ${count} names in ${size} bytes`);
  const blob = reader.take(size);

  const names: string[] = [];
  let start = 0;
  while (names.length < count) {
    const end = blob.indexOf(0, start);
    if (end < 0) throw new BlkFormatError(`name table ends after ${names.length} of ${count} names`);
    names.push(decodeText(blob.subarray(start, end)));
    start = end + 1;
  }
  return names;
}

export function writeNameTable(writer: ByteWriter, names: readonly string[]): void {
  writer.varUint(names.length);
  if (names.length === 0) return;
  const encoded = names.map(encodeText);
  writer.varUint(encoded.reduce((total, bytes) => total + bytes.length + 1, 0));
  for (const bytes of encoded) {
    if (bytes.includes(0)) throw new BlkFormatError('a name cannot contain a NUL character');
    writer.bytes(bytes);
    writer.u8(0);
  }
}

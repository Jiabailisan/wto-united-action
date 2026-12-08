/** The bytes are not a BLK document this code understands, or a document cannot be encoded. */
export class BlkFormatError extends Error {
  override name = 'BlkFormatError';
}

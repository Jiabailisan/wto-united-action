/** The bytes are not a .vromfs.bin data pack this code understands, or an edit would make it invalid. */
export class VromfsFormatError extends Error {
  override name = 'VromfsFormatError';
}

/**
 * The game's .vromfs.bin data packs. Two layers:
 * - container (container.ts): header, zstd compression with a small XOR obfuscation, an MD5
 *   of the inner image, and a 256-byte signature tail;
 * - image (image.ts): the file table (names, offsets, optional SHA-1 digests) and file data.
 */
export { getFile, putFile, readArchive, writeArchive, type Archive } from './archive.ts';
export { PackType, type ContainerInfo } from './container.ts';
export { VromfsFormatError } from './errors.ts';
export { NAME_MAP_PATH, type ImageLayout } from './image.ts';

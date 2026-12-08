/**
 * Parameter type ids and value sizes of the binary format.
 *
 * Source: DagorEngine prog/dagorInclude/ioSys/dag_dataBlock.h (DataBlock::ParamType and
 * dblk::get_type_size). A value of at most INLINE_SIZE bytes is stored inside the
 * parameter record itself; a larger one is stored in the complex-data area and the
 * record holds its offset. Strings are always referenced, never inline.
 */
import type { BlkValueType } from './model.ts';
import { BlkFormatError } from './errors.ts';

export const INLINE_SIZE = 4;

interface TypeInfo {
  readonly id: number;
  readonly type: BlkValueType;
  /** Bytes of the value; 0 for strings, whose length varies. */
  readonly size: number;
}

const TYPES: readonly TypeInfo[] = [
  { id: 1, type: 'string', size: 0 },
  { id: 2, type: 'int', size: 4 },
  { id: 3, type: 'real', size: 4 },
  { id: 4, type: 'point2', size: 8 },
  { id: 5, type: 'point3', size: 12 },
  { id: 6, type: 'point4', size: 16 },
  { id: 7, type: 'ipoint2', size: 8 },
  { id: 8, type: 'ipoint3', size: 12 },
  { id: 9, type: 'bool', size: 1 },
  { id: 10, type: 'color', size: 4 },
  { id: 11, type: 'matrix', size: 48 },
  { id: 12, type: 'int64', size: 8 },
  { id: 13, type: 'ipoint4', size: 16 },
];

const BY_ID = new Map(TYPES.map((info) => [info.id, info]));
const BY_TYPE = new Map(TYPES.map((info) => [info.type, info]));

export function typeById(id: number): TypeInfo {
  const info = BY_ID.get(id);
  if (!info) throw new BlkFormatError(`unknown parameter type id ${id}`);
  return info;
}

export function typeByName(type: BlkValueType): TypeInfo {
  const info = BY_TYPE.get(type);
  if (!info) throw new BlkFormatError(`unknown parameter type ${type}`);
  return info;
}

export function isInline(info: TypeInfo): boolean {
  return info.type !== 'string' && info.size <= INLINE_SIZE;
}

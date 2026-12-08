/**
 * Decode the body of a binary BLK (after the format label) into a block tree.
 *
 * Layout (DagorEngine blk_serialize.cpp, DataBlock::loadFromBinDump):
 *   name table                     this document's own names (name-table.ts)
 *   varUint block count
 *   varUint parameter count
 *   varUint complex-data size
 *   complex data                   strings and values too large to store inline
 *   parameter records              8 bytes each, every block's parameters in block order
 *   block records, one per block in breadth-first order (block 0 is the root):
 *     varUint name index + 1       0 for the root
 *     varUint parameter count
 *     varUint sub-block count
 *     varUint first sub-block      only when the sub-block count is not 0
 *     varUint first parameter      only in the deduplicated variant, and only with parameters
 *
 * Name indices count the shared name map (if any) first, then this document's own names.
 */
import type { BlkBlock, BlkParam } from '../model.ts';
import { BlkFormatError } from '../errors.ts';
import type { ByteReader } from './byte-reader.ts';
import { readNameTable } from './name-table.ts';
import { decodeValue, type DecodeContext } from './param-values.ts';

const PARAM_RECORD_SIZE = 8;

export interface DumpLayout {
  /** Names from the data pack's shared name map; empty for a self-contained document. */
  readonly sharedNames: readonly string[];
  /** Block records carry an explicit first-parameter index. */
  readonly deduplicated: boolean;
}

interface BlockRecord {
  readonly nameIndex: number | null;
  readonly firstParam: number;
  readonly paramCount: number;
  readonly firstBlock: number;
  readonly blockCount: number;
}

export function decodeDump(reader: ByteReader, layout: DumpLayout): BlkBlock {
  const names = [...layout.sharedNames, ...readNameTable(reader)];
  const blockCount = reader.varUint();
  const paramCount = reader.varUint();
  const complexSize = reader.varUint();
  if (blockCount === 0) throw new BlkFormatError('a BLK document has at least the root block');

  const complex = reader.take(complexSize);
  const params = decodeParams(reader.take(paramCount * PARAM_RECORD_SIZE), { names, complex });
  const records = readBlockRecords(reader, blockCount, params.length, names.length, layout.deduplicated);
  return assembleTree(records, params, names);
}

function decodeParams(records: Uint8Array, context: DecodeContext): BlkParam[] {
  const view = new DataView(records.buffer, records.byteOffset, records.byteLength);
  const params: BlkParam[] = [];
  for (let offset = 0; offset < records.length; offset += PARAM_RECORD_SIZE) {
    const header = view.getUint32(offset, true);
    const nameIndex = header & 0xff_ffff;
    const name = context.names[nameIndex];
    if (name === undefined) {
      throw new BlkFormatError(`parameter ${offset / PARAM_RECORD_SIZE} refers to name ${nameIndex}, table has ${context.names.length}`);
    }
    params.push({ name, value: decodeValue(header >>> 24, view.getUint32(offset + 4, true), context) });
  }
  return params;
}

function readBlockRecords(reader: ByteReader, blockCount: number, paramCount: number, nameCount: number,
                          deduplicated: boolean): BlockRecord[] {
  const records: BlockRecord[] = [];
  let nextFirstBlock = 1;
  let nextParam = 0;
  for (let index = 0; index < blockCount; index++) {
    const nameIndexPlusOne = reader.varUint();
    const ownParams = reader.varUint();
    const ownBlocks = reader.varUint();
    const firstBlock = ownBlocks ? reader.varUint() : 0;
    const firstParam = deduplicated ? (ownParams ? reader.varUint() : 0) : nextParam;

    if (nameIndexPlusOne > nameCount) throw new BlkFormatError(`block ${index} refers to name ${nameIndexPlusOne - 1}, table has ${nameCount}`);
    if (ownBlocks && (firstBlock !== nextFirstBlock || firstBlock + ownBlocks > blockCount)) {
      throw new BlkFormatError(`block ${index} has an inconsistent sub-block range`);
    }
    if (firstParam + ownParams > paramCount) throw new BlkFormatError(`block ${index} has an inconsistent parameter range`);

    records.push({ nameIndex: nameIndexPlusOne ? nameIndexPlusOne - 1 : null, firstParam, paramCount: ownParams, firstBlock, blockCount: ownBlocks });
    nextFirstBlock += ownBlocks;
    if (!deduplicated) nextParam += ownParams;
  }
  if (nextFirstBlock !== blockCount) throw new BlkFormatError(`${blockCount - nextFirstBlock} block(s) are unreachable from the root`);
  return records;
}

function assembleTree(records: readonly BlockRecord[], params: readonly BlkParam[], names: readonly string[]): BlkBlock {
  const blocks: BlkBlock[] = records.map((record) => ({
    name: record.nameIndex === null ? '' : names[record.nameIndex]!,
    // copied so that blocks sharing a parameter run (deduplicated variant) can be edited independently
    params: params.slice(record.firstParam, record.firstParam + record.paramCount).map((param) => ({ ...param })),
    blocks: [],
  }));
  records.forEach((record, index) => {
    blocks[index]!.blocks = blocks.slice(record.firstBlock, record.firstBlock + record.blockCount);
  });
  return blocks[0]!;
}

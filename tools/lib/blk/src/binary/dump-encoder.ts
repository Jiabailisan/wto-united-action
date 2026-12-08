/**
 * Encode a block tree as the body of a self-contained binary BLK (no shared name map,
 * no deduplication). The layout is the one dump-decoder.ts reads; the order of work follows
 * DagorEngine's DataBlock::saveToBinStreamWithoutNames: strings go into the complex-data
 * area first, then, after aligning to 4 bytes, the other values too large to store inline.
 *
 * Every string value is stored in the complex-data area; the format also allows pointing
 * at an equal entry of the name table, but nothing requires it.
 */
import type { BlkBlock, BlkParam } from '../model.ts';
import { BlkFormatError } from '../errors.ts';
import { typeByName } from '../param-types.ts';
import { ByteWriter } from './byte-writer.ts';
import { writeNameTable } from './name-table.ts';
import { appendComplex, appendString, encodeInline, storesInline } from './param-values.ts';

const MAX_NAMES = 0xff_ffff;
const MAX_CHILDREN = 0xffff;

export function encodeDump(writer: ByteWriter, root: BlkBlock): void {
  const order = breadthFirst(root);
  const params = order.flatMap((block) => block.params);
  const names = collectNames(order, root);
  const complex = new ByteWriter();
  const values = encodeValues(params, complex);

  writeNameTable(writer, names.list);
  writer.varUint(order.length);
  writer.varUint(params.length);
  writer.varUint(complex.length);
  writer.bytes(complex.toBytes());
  params.forEach((param, index) => {
    writer.u32(names.indexOf(param.name) + typeByName(param.value.type).id * 0x100_0000);
    writer.u32(values[index]!);
  });

  let nextFirstBlock = 1;
  for (const block of order) {
    if (block.params.length > MAX_CHILDREN || block.blocks.length > MAX_CHILDREN) {
      throw new BlkFormatError(`block "${block.name}" has more than ${MAX_CHILDREN} parameters or sub-blocks`);
    }
    writer.varUint(block === root ? 0 : names.indexOf(block.name) + 1);
    writer.varUint(block.params.length);
    writer.varUint(block.blocks.length);
    if (block.blocks.length) {
      writer.varUint(nextFirstBlock);
      nextFirstBlock += block.blocks.length;
    }
  }
}

function breadthFirst(root: BlkBlock): BlkBlock[] {
  const order = [root];
  for (let index = 0; index < order.length; index++) order.push(...order[index]!.blocks);
  return order;
}

function encodeValues(params: readonly BlkParam[], complex: ByteWriter): number[] {
  const values = new Array<number>(params.length);
  params.forEach((param, index) => {
    if (param.value.type === 'string') values[index] = appendString(complex, param.value.value);
  });
  let aligned = false;
  params.forEach((param, index) => {
    if (param.value.type === 'string') return;
    if (storesInline(param.value)) {
      values[index] = encodeInline(param.value) >>> 0;
      return;
    }
    if (!aligned) {
      complex.align(4);
      aligned = true;
    }
    values[index] = appendComplex(complex, param.value);
  });
  return values;
}

class NameIndex {
  readonly list: string[] = [];
  private readonly indices = new Map<string, number>();

  add(name: string): void {
    if (this.indices.has(name)) return;
    if (this.list.length >= MAX_NAMES) throw new BlkFormatError(`more than ${MAX_NAMES} distinct names`);
    this.indices.set(name, this.list.length);
    this.list.push(name);
  }

  indexOf(name: string): number {
    const index = this.indices.get(name);
    if (index === undefined) throw new BlkFormatError(`name "${name}" was not collected`);
    return index;
  }
}

function collectNames(order: readonly BlkBlock[], root: BlkBlock): NameIndex {
  const names = new NameIndex();
  for (const block of order) {
    if (block !== root) names.add(block.name);
    for (const param of block.params) names.add(param.name);
  }
  return names;
}

import { Hash, HexNumber, OutPoint, blockchain } from '@ckb-lumos/base';
import { InvalidCellIdError } from '../error';
import { append0x, remove0x } from './hex';

/**
 * The normalized form of an out point: the tx hash in lower case with the 0x prefix, and the index as a hex number
 * with the 0x prefix and without leading zeros. Equivalent out points (e.g. `0XAB…:0x01` and `0xab…:0x1`) have
 * the same normalized form. Use it for the out points that go into a transaction: the other forms are not valid there.
 * Throws InvalidCellIdError for an invalid out point.
 */
// The format is checked before anything is normalized, so only the case, a missing prefix of the tx hash and
// leading zeros of the index are normalized. Any other input (a repeated prefix, whitespace, a wrong length,
// characters that are not hex, an index over 32 bits) is an invalid out point: it throws, and is not repaired.
const TX_HASH_PATTERN = /^(0x)?[0-9a-f]{64}$/i;
const INDEX_PATTERN = /^0x0*[0-9a-f]{1,8}$/i;
export const normalizeOutPoint = ({ txHash, index }: { txHash: string; index: string }) => {
  if (
    typeof txHash !== 'string' ||
    typeof index !== 'string' ||
    !TX_HASH_PATTERN.test(txHash) ||
    !INDEX_PATTERN.test(index)
  ) {
    throw new InvalidCellIdError(`Invalid out point: txHash=${txHash}, index=${index}`);
  }
  return {
    txHash: append0x(remove0x(txHash)).toLowerCase(),
    index: `0x${BigInt(append0x(remove0x(index))).toString(16)}`,
  };
};

/**
 * The key of an out point, from its normalized form (see normalizeOutPoint()).
 * Use it wherever out points are compared or used as map keys.
 */
export const encodeOutPointKey = (outPoint: { txHash: string; index: string }): string => {
  const { txHash, index } = normalizeOutPoint(outPoint);
  return `${txHash}:${index}`;
};

// The CellId is the normalized key of the out point, see encodeOutPointKey()
export const encodeCellId = (txHash: Hash, index: HexNumber): string => {
  if (!/^0x/i.test(txHash) || !/^0x/i.test(index)) {
    throw new InvalidCellIdError(`Cannot encode CellId due to valid format: txHash=${txHash}, index=${index}`);
  }
  try {
    const outPoint = normalizeOutPoint({ txHash, index });
    blockchain.OutPoint.pack(outPoint);
    return encodeOutPointKey(outPoint);
  } catch {
    throw new InvalidCellIdError(`Cannot encode CellId due to valid format: txHash=${txHash}, index=${index}`);
  }
};

export const decodeCellId = (cellId: string): OutPoint => {
  const [txHash, index] = cellId.split(':');
  if (!txHash.startsWith('0x') || !index.startsWith('0x')) {
    throw new InvalidCellIdError(`Cannot decode CellId: ${cellId}`);
  }
  try {
    blockchain.OutPoint.pack({
      txHash,
      index,
    });
    return {
      txHash: append0x(txHash),
      index: append0x(index),
    };
  } catch {
    throw new InvalidCellIdError(`Cannot decode CellId due to valid format: ${cellId}`);
  }
};

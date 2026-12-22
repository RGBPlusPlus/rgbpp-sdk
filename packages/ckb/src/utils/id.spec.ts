import { describe, it, expect } from 'vitest';
import { encodeCellId, decodeCellId, encodeOutPointKey, normalizeOutPoint } from './id';
import { InvalidCellIdError } from '../error';

describe('cell id', () => {
  it('encodeCellId', () => {
    expect(encodeCellId('0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65', '0x0')).toBe(
      '0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65:0x0',
    );
    expect(encodeCellId('0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65', '0xffffffff')).toBe(
      '0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65:0xffffffff',
    );

    // Equivalent out points have the same id: the tx hash in lower case, the index without leading zeros
    expect(encodeCellId('0x7610EFAEC3B9CE66349909FEA88A1AE78CD488DE3128BC6F71AFC068306E0E65', '0x0A')).toBe(
      '0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65:0xa',
    );
    // The prefix in upper case
    expect(encodeCellId('0X7610EFAEC3B9CE66349909FEA88A1AE78CD488DE3128BC6F71AFC068306E0E65', '0X0A')).toBe(
      '0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65:0xa',
    );

    expect(() =>
      encodeCellId('0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e6', '0x0'),
    ).toThrowError();
    expect(() =>
      encodeCellId('0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65', '0xffffffff01'),
    ).toThrowError();
    expect(() =>
      encodeCellId('7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65', '0x0'),
    ).toThrowError();
    expect(() =>
      encodeCellId('0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65', '0'),
    ).toThrowError();
  });
  it('normalizeOutPoint', () => {
    const txHash = '0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65';
    const normalized = { txHash, index: '0xa' };
    expect(normalizeOutPoint({ txHash, index: '0xa' })).toEqual(normalized);
    expect(normalizeOutPoint({ txHash: txHash.toUpperCase(), index: '0X0A' })).toEqual(normalized);
    expect(normalizeOutPoint({ txHash: txHash.slice(2).toUpperCase(), index: '0x00a' })).toEqual(normalized);
    expect(normalizeOutPoint({ txHash, index: '0x00' })).toEqual({ txHash, index: '0x0' });
    expect(encodeOutPointKey({ txHash: txHash.toUpperCase(), index: '0X0A' })).toBe(`${txHash}:0xa`);
    expect(normalizeOutPoint({ txHash, index: '0xffffffff' })).toEqual({ txHash, index: '0xffffffff' });
    expect(normalizeOutPoint({ txHash, index: '0x00ffffffff' })).toEqual({ txHash, index: '0xffffffff' });
  });
  // Only the case, a missing prefix of the tx hash and leading zeros of the index are normalized:
  // anything else is an invalid out point, and is not repaired
  it.each([
    ['a tx hash with a repeated prefix', { txHash: `0x0x${'ab'.repeat(32)}`, index: '0x1' }],
    ['a tx hash that is too short', { txHash: `0x${'ab'.repeat(31)}`, index: '0x1' }],
    ['a tx hash that is too long', { txHash: `0x${'ab'.repeat(33)}`, index: '0x1' }],
    ['a tx hash that is not hex', { txHash: `0x${'zz'.repeat(32)}`, index: '0x1' }],
    ['a tx hash with whitespace', { txHash: `0x${'ab'.repeat(32)} `, index: '0x1' }],
    ['an empty tx hash', { txHash: '', index: '0x1' }],
    ['an index with a repeated prefix', { txHash: `0x${'ab'.repeat(32)}`, index: '0x0x1' }],
    ['an index with whitespace', { txHash: `0x${'ab'.repeat(32)}`, index: '0x1 ' }],
    ['an index with leading whitespace', { txHash: `0x${'ab'.repeat(32)}`, index: ' 0x1' }],
    ['an index without the prefix', { txHash: `0x${'ab'.repeat(32)}`, index: '1' }],
    ['an index without digits', { txHash: `0x${'ab'.repeat(32)}`, index: '0x' }],
    ['an index that is not hex', { txHash: `0x${'ab'.repeat(32)}`, index: '0xg' }],
    ['an index over 32 bits', { txHash: `0x${'ab'.repeat(32)}`, index: '0x100000000' }],
    ['a negative index', { txHash: `0x${'ab'.repeat(32)}`, index: '-0x1' }],
  ])('rejects %s', (_, outPoint) => {
    expect(() => normalizeOutPoint(outPoint)).toThrowError(InvalidCellIdError);
    expect(() => encodeOutPointKey(outPoint)).toThrowError(InvalidCellIdError);
    expect(() => encodeCellId(outPoint.txHash, outPoint.index)).toThrowError(InvalidCellIdError);
  });
  it('decodeCellId', () => {
    expect(decodeCellId('0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65:0x0')).toStrictEqual({
      txHash: '0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65',
      index: '0x0',
    });
    expect(decodeCellId('0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65:0xffffffff')).toStrictEqual(
      {
        txHash: '0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65',
        index: '0xffffffff',
      },
    );

    expect(() => decodeCellId('0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e6:0x0')).toThrowError();
    expect(() =>
      decodeCellId('0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65:0xffffffff01'),
    ).toThrowError();
    expect(() => decodeCellId('7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65:0x0')).toThrowError();
    expect(() => decodeCellId('0x7610efaec3b9ce66349909fea88a1ae78cd488de3128bc6f71afc068306e0e65:0')).toThrowError();
  });
});

import { describe, it, expect } from 'vitest';
import { OfflineCollector } from './offline';
import { IndexerCell } from '../types';

describe('OfflineCollector', () => {
  const txHash = `0x${'ab'.repeat(32)}`;
  const lock: CKBComponents.Script = { codeHash: `0x${'11'.repeat(32)}`, hashType: 'type', args: '0x01' };
  const cellAt = (outPoint: CKBComponents.OutPoint, outputData = '0x'): IndexerCell => ({
    blockNumber: '0x0',
    txIndex: '0x0',
    outPoint,
    output: { capacity: '0x174876e800', lock },
    outputData,
  });

  // The same out point, written in two equivalent ways
  const lowerCase = { txHash, index: '0x1' };
  const upperCase = { txHash: `0x${'AB'.repeat(32)}`, index: '0x01' };

  it.each([
    ['lower case first', [lowerCase, upperCase]],
    ['upper case first', [upperCase, lowerCase]],
  ])('finds a cell by any form of its out point, given %s', async (_, outPoints) => {
    const collector = new OfflineCollector(outPoints.map((outPoint) => cellAt(outPoint)));

    // The two cells are the same cell
    expect(await collector.getCells({ lock })).toHaveLength(1);
    for (const outPoint of [lowerCase, upperCase]) {
      expect((await collector.getLiveCell(outPoint)).output.lock).toEqual(lock);
    }
    expect(await collector.getLiveCells([lowerCase, upperCase])).toHaveLength(2);
  });

  it('returns normalized out points, as they become the inputs of a transaction', async () => {
    const prefixInUpperCase = { txHash: `0X${'AB'.repeat(32)}`, index: '0X01' };
    const collector = new OfflineCollector([cellAt(prefixInUpperCase), cellAt(lowerCase)]);

    const cells = await collector.getCells({ lock });
    expect(cells.map((cell) => cell.outPoint)).toEqual([lowerCase]);
    expect((await collector.getLiveCell(prefixInUpperCase)).output.lock).toEqual(lock);
  });

  it('throws for a cell it was not given', async () => {
    const collector = new OfflineCollector([cellAt(lowerCase)]);
    await expect(collector.getLiveCell({ txHash, index: '0x2' })).rejects.toThrow('not found');
  });
});

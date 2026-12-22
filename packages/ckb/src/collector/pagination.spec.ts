import { describe, it, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import { Collector } from '.';
import { IndexerError } from '../error';

// The indexer is mocked: how long fetching every page of a real address takes depends on the network and on how
// many cells the address has collected, which made the test time out
vi.mock('axios');

describe('collector getCells pagination', () => {
  const PAGE_SIZE = 100;
  const lock: CKBComponents.Script = { codeHash: `0x${'11'.repeat(32)}`, hashType: 'type', args: '0x01' };
  const collector = new Collector({ ckbNodeUrl: 'http://localhost:1', ckbIndexerUrl: 'http://localhost:1/indexer' });
  const request = vi.mocked(axios as unknown as (config: { data: string }) => Promise<unknown>);

  // An indexer with `total` cells: a page starts after the cell the cursor names
  const cellAt = (i: number) => ({
    block_number: '0x1',
    tx_index: '0x0',
    out_point: { tx_hash: `0x${i.toString(16).padStart(64, '0')}`, index: '0x0' },
    output: { capacity: '0x174876e800', lock: { code_hash: lock.codeHash, hash_type: lock.hashType, args: lock.args } },
    output_data: '0x',
  });
  const cursors: (string | null)[] = [];
  const serve = (total: number) => {
    request.mockImplementation(async ({ data }) => {
      const [, order, limit, cursor] = JSON.parse(data).params;
      expect(order).toBe('asc');
      cursors.push(cursor ?? null);
      const start = cursor ? Number(cursor) : 0;
      const objects = Array.from({ length: Math.min(Number(limit), total - start) }, (_, i) => cellAt(start + i));
      return { data: { result: { objects, last_cursor: `0x${(start + objects.length).toString(16)}` } } };
    });
  };

  beforeEach(() => {
    request.mockReset();
    cursors.length = 0;
  });

  it.each([
    ['no cell', 0, [null]],
    ['less than a page', PAGE_SIZE - 1, [null]],
    ['exactly a page', PAGE_SIZE, [null, '0x64']],
    ['several pages', 2 * PAGE_SIZE + 50, [null, '0x64', '0xc8']],
    ['exactly several pages', 3 * PAGE_SIZE, [null, '0x64', '0xc8', '0x12c']],
  ])('collects every cell once with %s', async (_, total, expectedCursors) => {
    serve(total);

    const cells = await collector.getCells({ lock });

    expect(cells).toHaveLength(total);
    expect(new Set(cells.map((cell) => `${cell.outPoint.txHash}-${cell.outPoint.index}`)).size).toBe(total);
    cells.forEach((cell, i) => {
      expect(cell.outPoint.txHash).toBe(cellAt(i).out_point.tx_hash);
      expect(cell.output.lock).toEqual(lock);
    });
    // Each page is requested once, from the cursor the page before returned
    expect(cursors).toEqual(expectedCursors);
  });

  it('stops when the indexer returns no cursor', async () => {
    request.mockResolvedValue({
      data: { result: { objects: Array.from({ length: PAGE_SIZE }, (_, i) => cellAt(i)), last_cursor: '0x' } },
    });
    request.mockResolvedValueOnce({
      data: { result: { objects: Array.from({ length: PAGE_SIZE }, (_, i) => cellAt(i)), last_cursor: null } },
    });

    expect(await collector.getCells({ lock })).toHaveLength(PAGE_SIZE);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('throws when a page fails', async () => {
    serve(2 * PAGE_SIZE);
    request.mockImplementationOnce(async () => ({
      data: { result: { objects: Array.from({ length: PAGE_SIZE }, (_, i) => cellAt(i)), last_cursor: '0x64' } },
    }));
    request.mockImplementationOnce(async () => ({ data: {} }));

    await expect(collector.getCells({ lock })).rejects.toThrow(IndexerError);
  });
});

import { describe, expect, it } from 'vitest';
import { Cell } from '@ckb-lumos/base';
import { AddressType, Utxo, encodeUtxoId } from '@rgbpp-sdk/btc';
import { append0x, encodeCellId, getXudtTypeScript, u128ToLe } from '@rgbpp-sdk/ckb';
import {
  AssetGroup,
  AssetGroupSummary,
  AssetSummarizer,
  TransactionGroupSummary,
  encodeXudtTypeKey,
} from '../src/rgbpp/summary/asset-summarizer';
// From its own module: '../src' would bring the whole SDK source into a type check of this file
import type { RgbppTransferAllTxsResult } from '../src/rgbpp/types/xudt';

// Vitest does not check types, and tsconfig.json covers src only. The type checks in this file
// (old shapes that must stay valid, explicit `undefined` under exactOptionalPropertyTypes) are checked with:
//   tsc --noEmit --exactOptionalPropertyTypes on a tsconfig that includes only this file

const isMainnet = false;
// Offline: the support check uses the built-in lists and requests nothing
const offline = true;

const xudtType = { ...getXudtTypeScript(isMainnet), args: `0x${'aa'.repeat(32)}` };
const xudtTypeKey = encodeXudtTypeKey(xudtType);

const createUtxo = (seed: string, vout = 1): Utxo => ({
  txid: seed.repeat(32),
  vout,
  value: 546,
  address: 'tb1qtest',
  addressType: AddressType.P2WPKH,
  scriptPk: '0014' + '00'.repeat(20),
});

const createXudtCell = (seed: string, amount: bigint): Cell => ({
  cellOutput: {
    capacity: '0x5e9f53e00',
    lock: { codeHash: `0x${'00'.repeat(32)}`, hashType: 'type', args: '0x' },
    type: xudtType,
  },
  data: append0x(u128ToLe(amount)),
  outPoint: { txHash: `0x${seed.repeat(32)}`, index: '0x0' },
});

// A summary in the shape it had before xudtAssetsByType existed, as a caller may have built or cached it
const createLegacySummary = (seed: string, amount: bigint) => {
  const cellId = encodeCellId(`0x${seed.repeat(32)}`, '0x0');
  return {
    utxoId: encodeUtxoId(seed.repeat(32), 1),
    cellIds: [cellId],
    xudtCellIds: [cellId],
    xudtAssets: { [xudtType.args]: { utxoCount: 1, cellCount: 1, amount } },
  };
};

describe('AssetSummarizer', () => {
  describe('summarizeGroups() with summaries that have no xudtAssetsByType', () => {
    it('summarizes a legacy summary', () => {
      // The old shape is still an AssetGroupSummary
      const legacy: AssetGroupSummary = createLegacySummary('11', 100n);
      const summary = new AssetSummarizer(isMainnet).summarizeGroups([legacy]);

      expect(summary.utxoIds).toEqual([legacy.utxoId]);
      expect(summary.cellCount).toBe(1);
      expect(summary.xudtAssets[xudtType.args]).toEqual({ utxoCount: 1, cellCount: 1, amount: 100n });
      // The type script of the xUDT is not known from a legacy summary
      expect(summary.xudtAssetsByType).toEqual({});
    });

    it('summarizes the legacy summaries stored in the summarizer', () => {
      const summarizer = new AssetSummarizer(isMainnet);
      summarizer.groups.push(createLegacySummary('11', 100n));

      const summary = summarizer.summarizeGroups();
      expect(summary.xudtAssets[xudtType.args]!.amount).toBe(100n);
      expect(summary.xudtAssetsByType).toEqual({});
    });

    it('summarizes legacy summaries together with new ones', () => {
      const summarizer = new AssetSummarizer(isMainnet);
      const added = summarizer.addGroup(createUtxo('22'), [createXudtCell('22', 30n)], offline);
      expect(added.xudtAssetsByType[xudtTypeKey]!.amount).toBe(30n);

      const summary = summarizer.summarizeGroups([createLegacySummary('11', 100n), added]);
      expect(summary.utxoCount).toBe(2);
      expect(summary.xudtAssets[xudtType.args]).toEqual({ utxoCount: 2, cellCount: 2, amount: 130n });
      // Only the summaries that have the type script are counted by type
      expect(summary.xudtAssetsByType).toEqual({
        [xudtTypeKey]: { type: xudtType, utxoCount: 1, cellCount: 1, amount: 30n },
      });
    });
  });

  describe('TransactionGroupSummary', () => {
    it('is still the type of a summary that has no xudtAssetsByType', () => {
      // A type check, see the note on type checks below: these objects were valid before the field existed
      const legacy: TransactionGroupSummary = {
        utxoCount: 0,
        cellCount: 0,
        xudtCellCount: 0,
        utxoIds: [],
        cellIds: [],
        xudtCellIds: [],
        xudtAssets: {},
      };
      const legacyResult: RgbppTransferAllTxsResult = {
        transactions: [],
        summary: { included: legacy, excluded: legacy },
      };
      expect(legacyResult.summary.included.xudtAssetsByType).toBeUndefined();

      // What the summarizer returns always has the map: no check for undefined is needed to read it
      const summary = new AssetSummarizer(isMainnet).summarizeGroups([]);
      expect(Object.keys(summary.xudtAssetsByType)).toEqual([]);
    });
  });

  describe('addGroups()', () => {
    it('accepts a group that extends AssetGroup', () => {
      // AssetGroup is an interface with the UTXO, as before: it can be extended, and its utxo read
      interface LabeledGroup extends AssetGroup {
        label: string;
      }
      const group: LabeledGroup = { label: 'a', utxo: createUtxo('33'), cells: [createXudtCell('33', 5n)] };
      const summary = new AssetSummarizer(isMainnet).addGroups([group], offline);

      expect(summary.utxoIds).toEqual([encodeUtxoId(group.utxo.txid, group.utxo.vout)]);
      expect(summary.xudtAssetsByType[xudtTypeKey]!.amount).toBe(5n);
    });

    it('uses the UTXO of a group whose utxoId has no value', () => {
      const utxo = createUtxo('44');
      const group = { utxo, utxoId: undefined, cells: [createXudtCell('44', 5n)] };
      const summary = new AssetSummarizer(isMainnet).addGroups([group], offline);

      expect(summary.utxoIds).toEqual([encodeUtxoId(utxo.txid, utxo.vout)]);
    });

    it('uses the UTXO ID of a group whose utxo has no value', () => {
      const utxoId = encodeUtxoId('55'.repeat(32), 2);
      const group = { utxo: undefined, utxoId, cells: [createXudtCell('55', 5n)] };
      const summary = new AssetSummarizer(isMainnet).addGroups([group], offline);

      expect(summary.utxoIds).toEqual([utxoId]);
    });

    it('uses the UTXO of a group that has both', () => {
      const utxo = createUtxo('66');
      const group = { utxo, utxoId: encodeUtxoId('77'.repeat(32), 0), cells: [createXudtCell('66', 5n)] };
      const summary = new AssetSummarizer(isMainnet).addGroups([group], offline);

      expect(summary.utxoIds).toEqual([encodeUtxoId(utxo.txid, utxo.vout)]);
    });

    it('rejects a group with neither a UTXO nor a UTXO ID', () => {
      // Not a valid group for TypeScript, but a JavaScript caller can pass it
      const group = { utxo: undefined, utxoId: undefined, cells: [] } as unknown as AssetGroup;
      expect(() => new AssetSummarizer(isMainnet).addGroups([group], offline)).toThrow(/utxo/i);
    });
  });
});

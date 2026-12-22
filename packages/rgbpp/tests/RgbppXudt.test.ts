import { describe, expect, it, vi, afterEach } from 'vitest';
import { bitcoin, encodeUtxoId } from '@rgbpp-sdk/btc';
import {
  CellDepsObject,
  getBtcTimeLockDep,
  getRgbppLockDep,
  getUniqueTypeDep,
  getUtxoAirdropBadgeTypeDep,
  getXudtDep,
  getXudtTypeScript,
  leToU128,
  unpackRgbppLockArgs,
} from '@rgbpp-sdk/ckb';
import { bytes } from '@ckb-lumos/codec';
import { blockchain } from '@ckb-lumos/base';
import { RgbppTxGroup } from '../src/rgbpp/utils/transaction';
import { buildRgbppTransferAllTxs, sendRgbppTxGroups } from '../src';
import { createP2trAccount, signPsbt } from './shared/account';
import { btcNetworkType, btcSource, ckbCollector, isMainnet } from './shared/env';

import MOCKED_50_INCLUDED_AND_41_EXCLUDED from './mocked/50-included-41-excluded';

// Pin the cell deps to the SDK's built-in values, so the snapshot does not depend on
// the remote cell-deps JSON (which changes whenever a contract is redeployed).
const PINNED_CELL_DEPS: CellDepsObject = {
  rgbpp: {
    mainnet: getRgbppLockDep(true),
    testnet: getRgbppLockDep(false),
    signet: getRgbppLockDep(false, 'Signet'),
  },
  btcTime: {
    mainnet: getBtcTimeLockDep(true),
    testnet: getBtcTimeLockDep(false),
    signet: getBtcTimeLockDep(false, 'Signet'),
  },
  xudt: { testnet: getXudtDep(false) },
  unique: { testnet: getUniqueTypeDep(false) },
  utxoAirdropBadge: {
    testnet: getUtxoAirdropBadgeTypeDep(false),
    mainnet: getUtxoAirdropBadgeTypeDep(true),
  },
  compatibleXudt: {},
};

// Deep-copies `value`, replacing `from` with `to` in every string (the mocked data has BigInts, so no JSON)
const replaceInStrings = <T>(value: T, from: string, to: string): T => {
  if (typeof value === 'string') {
    return value.replaceAll(from, to) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceInStrings(item, from, to)) as T;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key.replaceAll(from, to), replaceInStrings(item, from, to)]),
    ) as T;
  }
  return value;
};

describe('RgbppXudt', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  describe('buildRgbppTransferAllTxs()', () => {
    const mocked = MOCKED_50_INCLUDED_AND_41_EXCLUDED;

    // The sender account (alice), with:
    // - 41 cells, all bound to the same UTXO
    // - 50 cells, each bound to an individual UTXO
    // The recipient account (bob), also the sponsor to pay for the transfer transactions on BTC
    // The target XUDT, transferring all this type of asset from alice to bob
    const alice = mocked.sender;
    const xudtTypeArgs = mocked.xudtTypeArgs;

    const buildTransferAll = async (
      vendorCellDeps: CellDepsObject,
      data: typeof mocked = mocked,
      compatibleXudtTypeScript?: CKBComponents.Script,
    ) => {
      const { sender, receiver } = data;
      // Mock service responses
      vi.spyOn(btcSource, 'getUtxo').mockImplementation((txid: string, vout: number) => {
        const utxoId = encodeUtxoId(txid, vout);
        if (sender.utxosByUtxoId[utxoId]) {
          return Promise.resolve(sender.utxosByUtxoId[utxoId]);
        }
        return Promise.resolve(undefined);
      });
      vi.spyOn(btcSource.service, 'getBtcUtxos').mockImplementation((address: string) => {
        if (address === sender.account.address) {
          return Promise.resolve(sender.btcUtxos);
        }
        if (address === receiver.account.address) {
          return Promise.resolve(receiver.btcUtxos);
        }
        return Promise.resolve([]);
      });
      vi.spyOn(btcSource.service, 'getRgbppAssetsByBtcAddress').mockImplementation((address: string) => {
        if (address === sender.account.address) {
          return Promise.resolve(sender.rgbppCells);
        }
        return Promise.resolve([]);
      });
      vi.spyOn(btcSource.service, 'getRgbppAssetsByBtcUtxo').mockImplementation((txid, vout) => {
        const utxoId = encodeUtxoId(txid, vout);
        if (sender.rgbppCellsByUtxoId[utxoId]) {
          return Promise.resolve(sender.rgbppCellsByUtxoId[utxoId]);
        }
        return Promise.resolve([]);
      });
      vi.spyOn(ckbCollector, 'getCells').mockImplementation(({ lock }) => {
        if (!lock) {
          return Promise.resolve([]);
        }
        const lockHash = bytes.hexify(blockchain.Script.pack(lock));
        if (sender.rgbppCellsByLockHash[lockHash]) {
          return Promise.resolve(sender.rgbppCellsByLockHash[lockHash]);
        }
        return Promise.resolve([]);
      });
      // The recorded live cells are keyed by the out point with a lower-case tx hash
      const liveCellOf = ({ txHash, index }: CKBComponents.OutPoint) =>
        sender.liveCellByOutPoint[JSON.stringify({ txHash: txHash.toLowerCase(), index })];
      vi.spyOn(ckbCollector, 'getLiveCells').mockImplementation((outPoints) => {
        return Promise.resolve(outPoints.map(liveCellOf));
      });
      vi.spyOn(ckbCollector, 'getLiveCell').mockImplementation((outPoint) => Promise.resolve(liveCellOf(outPoint)));
      // The recorded PSBTs contain no paymaster output
      vi.spyOn(btcSource, 'getPaymasterOutput').mockResolvedValue(undefined);

      // Transfer all assets from alice to bob
      return buildRgbppTransferAllTxs({
        ckb: {
          xudtTypeArgs,
          collector: ckbCollector,
          vendorCellDeps,
          compatibleXudtTypeScript,
        },
        btc: {
          assetAddresses: [sender.account.address],
          fromAddress: receiver.account.address,
          toAddress: receiver.account.address,
          dataSource: btcSource,
          feeRate: 1,
          pubkeyMap: {
            [sender.account.address]: sender.account.pubkey,
          },
        },
        isMainnet,
      });
    };

    it('50 included cells, 41 excluded cells', async () => {
      const result = await buildTransferAll(PINNED_CELL_DEPS);

      console.log('result.transactions.length', result.transactions.length);
      console.log('result.summary.included.assets', result.summary.included.xudtAssets);
      console.log('result.summary.excluded.assets', result.summary.excluded.xudtAssets);

      expect(result.summary.included.xudtAssets).toHaveProperty(xudtTypeArgs);
      expect(result.summary.included.xudtAssets[xudtTypeArgs].cellCount).toEqual(50);
      expect(result.summary.included.xudtAssets[xudtTypeArgs].utxoCount).toEqual(50);

      expect(result.summary.excluded.xudtAssets).toHaveProperty(xudtTypeArgs);
      expect(result.summary.excluded.xudtAssets[xudtTypeArgs].cellCount).toEqual(41);
      expect(result.summary.excluded.xudtAssets[xudtTypeArgs].utxoCount).toEqual(1);

      expect(result.transactions).toHaveLength(2);
      expect(result).toMatchSnapshot();
    }, 0);
    it('uses the vendorCellDeps passed by the caller', async () => {
      // A hash that differs from both the built-in fallback and the remote cell-deps JSON,
      // so the test fails if vendorCellDeps is not passed down to the CKB virtual tx builder
      const customRgbppDep: CKBComponents.CellDep = {
        outPoint: { txHash: `0x${'ab'.repeat(32)}`, index: '0x0' },
        depType: 'code',
      };
      const result = await buildTransferAll({
        ...PINNED_CELL_DEPS,
        rgbpp: { mainnet: customRgbppDep, testnet: customRgbppDep, signet: customRgbppDep },
      });

      expect(result.transactions).toHaveLength(2);
      for (const group of result.transactions) {
        const cellDeps = group.ckb.virtualTxResult.ckbRawTx.cellDeps;
        expect(cellDeps).toContainEqual(customRgbppDep);
        expect(cellDeps).toContainEqual({ ...customRgbppDep, outPoint: { ...customRgbppDep.outPoint, index: '0x1' } });
        expect(cellDeps.map((dep) => dep.outPoint?.txHash)).not.toContain(getRgbppLockDep(isMainnet).outPoint?.txHash);
      }
    }, 0);
    it('includes a custom xUDT only when the caller approves it in vendorCellDeps.compatibleXudt', async () => {
      // The same assets under a custom xUDT script
      const customCodeHash = `0x${'cd'.repeat(32)}`;
      const customData = replaceInStrings(mocked, getXudtTypeScript(isMainnet).codeHash, customCodeHash);
      const customXudtType: CKBComponents.Script = { codeHash: customCodeHash, hashType: 'type', args: xudtTypeArgs };
      const customXudtDep: CKBComponents.CellDep = {
        outPoint: { txHash: `0x${'ef'.repeat(32)}`, index: '0x0' },
        depType: 'code',
      };

      const approved = await buildTransferAll(
        { ...PINNED_CELL_DEPS, compatibleXudt: { [customCodeHash]: customXudtDep } },
        customData,
        customXudtType,
      );
      expect(approved.summary.included.xudtAssets[xudtTypeArgs].cellCount).toEqual(50);
      expect(approved.summary.excluded.xudtAssets[xudtTypeArgs].cellCount).toEqual(41);
      expect(approved.transactions).toHaveLength(2);
      for (const group of approved.transactions) {
        expect(group.ckb.virtualTxResult.ckbRawTx.cellDeps).toContainEqual(customXudtDep);
      }

      // Not approved: every UTXO holding it is excluded
      const notApproved = await buildTransferAll(PINNED_CELL_DEPS, customData, customXudtType);
      expect(notApproved.transactions).toHaveLength(0);
      expect(notApproved.summary.included.xudtAssets).not.toHaveProperty(xudtTypeArgs);
    }, 0);
    it('transfers only the target xUDT when another supported xUDT has the same args', async () => {
      // One UTXO holds, besides its target cell, a caller-approved xUDT with the target's args but another code hash
      const customCodeHash = `0x${'cd'.repeat(32)}`;
      const customXudtDep: CKBComponents.CellDep = {
        outPoint: { txHash: `0x${'ef'.repeat(32)}`, index: '0x0' },
        depType: 'code',
      };
      const customData = structuredClone(mocked);
      const targetCell = customData.sender.rgbppCells[0];
      const lock = targetCell.cellOutput.lock;
      const type = { ...targetCell.cellOutput.type!, codeHash: customCodeHash };
      const otherCell = {
        ...targetCell,
        cellOutput: { ...targetCell.cellOutput, type },
        outPoint: { txHash: `0x${'ab'.repeat(32)}`, index: '0x0' },
      };
      const { btcTxId, outIndex } = unpackRgbppLockArgs(lock.args);
      customData.sender.rgbppCellsByUtxoId[encodeUtxoId(btcTxId, outIndex)].push(otherCell);
      customData.sender.rgbppCellsByLockHash[bytes.hexify(blockchain.Script.pack(lock))].push({
        blockNumber: otherCell.blockNumber!,
        txIndex: otherCell.txIndex!,
        outPoint: otherCell.outPoint,
        output: otherCell.cellOutput,
        outputData: otherCell.data,
      });
      customData.sender.liveCellByOutPoint[JSON.stringify(otherCell.outPoint)] = {
        ...customData.sender.liveCellByOutPoint[JSON.stringify(targetCell.outPoint)],
        output: otherCell.cellOutput,
      };

      const result = await buildTransferAll(
        { ...PINNED_CELL_DEPS, compatibleXudt: { [customCodeHash]: customXudtDep } },
        customData,
      );

      // The requested amount covers the target xUDT only
      const transferred = result.transactions.reduce((sum, group) => {
        const { outputs, outputsData } = group.ckb.virtualTxResult.ckbRawTx;
        expect(outputs[0].type?.codeHash).toBe(getXudtTypeScript(isMainnet).codeHash);
        return sum + leToU128(outputsData[0]);
      }, 0n);
      const includedBefore = mocked.buildResult.summary.included.xudtAssets[xudtTypeArgs].amount;
      expect(transferred).toBe(includedBefore);

      // The summary by type script separates the two assets, the summary by args still merges them
      const typeHex = (script: CKBComponents.Script) => bytes.hexify(blockchain.Script.pack(script));
      const { xudtAssets, xudtAssetsByType } = result.summary.included;
      const targetSummary = xudtAssetsByType[typeHex({ ...type, codeHash: getXudtTypeScript(isMainnet).codeHash })];
      expect(targetSummary.amount).toBe(includedBefore);
      expect(targetSummary.cellCount).toBe(50);
      expect(targetSummary.utxoCount).toBe(50);
      expect(xudtAssetsByType[typeHex(type)]).toEqual({
        type,
        amount: leToU128(otherCell.data),
        cellCount: 1,
        utxoCount: 1,
      });
      expect(xudtAssets[xudtTypeArgs].amount).toBe(includedBefore + leToU128(otherCell.data));
      expect(xudtAssets[xudtTypeArgs].cellCount).toBe(51);
      expect(xudtAssets[xudtTypeArgs].utxoCount).toBe(50);

      // The other xUDT cell is preserved, with its cell dep
      const groups = result.transactions.filter((group) =>
        group.ckb.virtualTxResult.ckbRawTx.inputs.some(
          (input) => input.previousOutput?.txHash === otherCell.outPoint.txHash,
        ),
      );
      expect(groups).toHaveLength(1);
      const { outputs, outputsData, cellDeps } = groups[0].ckb.virtualTxResult.ckbRawTx;
      const preserved = outputs.findIndex((output) => output.type?.codeHash === customCodeHash);
      expect(outputsData[preserved]).toBe(otherCell.data);
      expect(cellDeps).toContainEqual(customXudtDep);
    }, 0);
    it('excludes a UTXO that is also bound to a cell without a type script, and transfers the others', async () => {
      // One of the 50 single-cell UTXOs also holds a cell with CKB only
      const customData = structuredClone(mocked);
      const targetCell = customData.sender.rgbppCells[0];
      const { btcTxId, outIndex } = unpackRgbppLockArgs(targetCell.cellOutput.lock.args);
      const utxoId = encodeUtxoId(btcTxId, outIndex);
      customData.sender.rgbppCellsByUtxoId[utxoId].push({
        ...targetCell,
        cellOutput: { capacity: targetCell.cellOutput.capacity, lock: targetCell.cellOutput.lock },
        data: '0x',
        outPoint: { txHash: `0x${'ab'.repeat(32)}`, index: '0x0' },
      });

      const result = await buildTransferAll(PINNED_CELL_DEPS, customData);

      const { included, excluded } = result.summary;
      expect(included.utxoCount).toBe(49);
      expect(included.utxoIds).not.toContain(utxoId);
      expect(included.xudtAssets[xudtTypeArgs].cellCount).toBe(49);
      // The UTXO with 41 cells, and the UTXO with the extra cell
      expect(excluded.utxoCount).toBe(2);
      expect(excluded.utxoIds).toContain(utxoId);
      expect(excluded.cellCount).toBe(43);
      expect(excluded.xudtAssets[xudtTypeArgs].cellCount).toBe(42);
    }, 0);
    it('counts a cell once when the service returns it twice', async () => {
      const customData = structuredClone(mocked);
      const targetCell = customData.sender.rgbppCells[0];
      const { btcTxId, outIndex } = unpackRgbppLockArgs(targetCell.cellOutput.lock.args);
      const utxoId = encodeUtxoId(btcTxId, outIndex);
      // The same cell again, with an equivalent out point
      customData.sender.rgbppCellsByUtxoId[utxoId].push({
        ...targetCell,
        outPoint: { txHash: `0x${targetCell.outPoint!.txHash.slice(2).toUpperCase()}`, index: '0x00' },
      });

      const result = await buildTransferAll(PINNED_CELL_DEPS, customData);

      const expected = mocked.buildResult.summary.included;
      expect(result.summary.included.utxoCount).toBe(expected.utxoCount);
      expect(result.summary.included.cellCount).toBe(expected.cellCount);
      expect(result.summary.included.xudtAssets[xudtTypeArgs]).toEqual(expected.xudtAssets[xudtTypeArgs]);
      expect(result.summary.excluded.cellCount).toBe(mocked.buildResult.summary.excluded.cellCount);
    }, 0);
    it('matches the cells of the collector whatever the case of their tx hashes', async () => {
      // The service returns the tx hash in lower case, the collector in upper case
      const customData = structuredClone(mocked);
      const targetCell = customData.sender.rgbppCells[0];
      const lockHash = bytes.hexify(blockchain.Script.pack(targetCell.cellOutput.lock));
      for (const cell of customData.sender.rgbppCellsByLockHash[lockHash]) {
        cell.outPoint.txHash = `0x${cell.outPoint.txHash.slice(2).toUpperCase()}`;
      }

      const result = await buildTransferAll(PINNED_CELL_DEPS, customData);

      expect(result.summary.included.cellCount).toBe(mocked.buildResult.summary.included.cellCount);
      expect(result.summary.included.cellIds).toContain(`${targetCell.outPoint!.txHash}:${targetCell.outPoint!.index}`);
    }, 0);
    it.each([
      ['the service', true, false],
      ['the collector', false, true],
      ['the service and the collector', true, true],
    ])(
      'builds the same transactions when %s returns out points with the 0X prefix',
      async (_, service, collector) => {
        const prefixInUpperCase = <T extends { txHash: string; index: string }>(outPoint: T) => ({
          ...outPoint,
          txHash: `0X${outPoint.txHash.slice(2).toUpperCase()}`,
          index: `0X${outPoint.index.slice(2)}`,
        });
        const customData = structuredClone(mocked);
        if (service) {
          // The same cell twice for each UTXO, the 0X form first
          for (const cells of Object.values(customData.sender.rgbppCellsByUtxoId)) {
            cells.unshift(...cells.map((cell) => ({ ...cell, outPoint: prefixInUpperCase(cell.outPoint!) })));
          }
        }
        if (collector) {
          for (const cells of Object.values(customData.sender.rgbppCellsByLockHash)) {
            cells.unshift(...cells.map((cell) => ({ ...cell, outPoint: prefixInUpperCase(cell.outPoint) })));
          }
        }

        const expected = await buildTransferAll(PINNED_CELL_DEPS);
        const result = await buildTransferAll(PINNED_CELL_DEPS, customData);

        expect(result.summary).toEqual(expected.summary);
        const ckbTxs = (transactions: typeof result.transactions) =>
          transactions.map((group) => group.ckb.virtualTxResult.ckbRawTx);
        expect(ckbTxs(result.transactions)).toEqual(ckbTxs(expected.transactions));
      },
      0,
    );
    it('excludes a UTXO that the BTC source no longer has, and transfers the others', async () => {
      // The assets API still returns the cells of a UTXO that is already spent on BTC
      const customData = structuredClone(mocked);
      const targetCell = customData.sender.rgbppCells[0];
      const { btcTxId, outIndex } = unpackRgbppLockArgs(targetCell.cellOutput.lock.args);
      const utxoId = encodeUtxoId(btcTxId, outIndex);
      const btcUtxos = customData.sender.btcUtxos.filter((utxo) => encodeUtxoId(utxo.txid, utxo.vout) !== utxoId);
      expect(btcUtxos).toHaveLength(customData.sender.btcUtxos.length - 1);
      customData.sender.btcUtxos = btcUtxos;

      const result = await buildTransferAll(PINNED_CELL_DEPS, customData);

      const { included, excluded } = result.summary;
      expect(included.utxoCount).toBe(49);
      expect(included.utxoIds).not.toContain(utxoId);
      // The UTXO with 41 cells, and the spent UTXO with its cell
      expect(excluded.utxoCount).toBe(2);
      expect(excluded.utxoIds).toContain(utxoId);
      expect(excluded.cellCount).toBe(42);
    }, 0);
    it.each([
      ['one txid', 1],
      ['all txids', Infinity],
    ])(
      'includes the UTXOs when the BTC source returns %s in upper case',
      async (_, count) => {
        const customData = structuredClone(mocked);
        customData.sender.btcUtxos.slice(0, count).forEach((utxo) => {
          utxo.txid = utxo.txid.toUpperCase();
        });

        const result = await buildTransferAll(PINNED_CELL_DEPS, customData);

        const { included, excluded } = mocked.buildResult.summary;
        expect(result.summary.included.utxoCount).toBe(included.utxoCount);
        expect(result.summary.included.utxoIds).toEqual(included.utxoIds);
        expect(result.summary.excluded.utxoIds).toEqual(excluded.utxoIds);
        expect(result.transactions).toHaveLength(2);
      },
      0,
    );
    it('excludes a UTXO that no longer holds the target xUDT, and transfers the others', async () => {
      // The address query still returns a target cell of a UTXO (old data), but the UTXO now holds only
      // a caller-approved xUDT with the same args and another code hash
      const customCodeHash = `0x${'cd'.repeat(32)}`;
      const customXudtDep: CKBComponents.CellDep = {
        outPoint: { txHash: `0x${'ef'.repeat(32)}`, index: '0x0' },
        depType: 'code',
      };
      const customData = structuredClone(mocked);
      const targetCell = customData.sender.rgbppCells[0];
      const lock = targetCell.cellOutput.lock;
      const otherCell = {
        ...targetCell,
        cellOutput: { ...targetCell.cellOutput, type: { ...targetCell.cellOutput.type!, codeHash: customCodeHash } },
        outPoint: { txHash: `0x${'ab'.repeat(32)}`, index: '0x0' },
      };
      const { btcTxId, outIndex } = unpackRgbppLockArgs(lock.args);
      const utxoId = encodeUtxoId(btcTxId, outIndex);
      customData.sender.rgbppCellsByUtxoId[utxoId] = [otherCell];
      customData.sender.rgbppCellsByLockHash[bytes.hexify(blockchain.Script.pack(lock))] = [
        {
          blockNumber: otherCell.blockNumber!,
          txIndex: otherCell.txIndex!,
          outPoint: otherCell.outPoint,
          output: otherCell.cellOutput,
          outputData: otherCell.data,
        },
      ];

      const result = await buildTransferAll(
        { ...PINNED_CELL_DEPS, compatibleXudt: { [customCodeHash]: customXudtDep } },
        customData,
      );

      const { included, excluded } = result.summary;
      expect(included.utxoCount).toBe(49);
      expect(included.utxoIds).not.toContain(utxoId);
      // The UTXO with 41 cells, and the UTXO without the target xUDT
      expect(excluded.utxoCount).toBe(2);
      expect(excluded.utxoIds).toContain(utxoId);
    }, 0);
    it('Sign P2WPKH/P2TR inputs and send transactions', async () => {
      const SEND_TX_GROUPS = false;

      const aliceAccount = createP2trAccount(alice.account.privateKey, btcNetworkType);

      // Sign transactions
      const signedGroups: RgbppTxGroup[] = mocked.buildResult.transactions.map((group) => {
        const psbt = bitcoin.Psbt.fromHex(group.btc.psbtHex);
        signPsbt(psbt, aliceAccount);
        psbt.finalizeAllInputs();

        return {
          ckbVirtualTxResult: JSON.stringify(group.ckb.virtualTxResult),
          btcTxHex: psbt.extractTransaction().toHex(),
        };
      });

      console.log('signedGroups', JSON.stringify(signedGroups, null, 2));

      if (!SEND_TX_GROUPS) {
        return;
      }

      // Send transactions
      const sentGroups = await sendRgbppTxGroups({
        txGroups: signedGroups,
        btcService: btcSource.service,
      });

      console.log('sentGroups', JSON.stringify(sentGroups, null, 2));
    }, 0);
  });
});

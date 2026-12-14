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
      vi.spyOn(ckbCollector, 'getLiveCells').mockImplementation((outPoints) => {
        const outPointsString = btoa(JSON.stringify(outPoints));
        for (const record of sender.liveCellsByOutPoints) {
          const aliceOutPointsString = btoa(JSON.stringify(record.outPoints));
          if (outPointsString === aliceOutPointsString) {
            return Promise.resolve(record.liveCells);
          }
        }
        return Promise.resolve([]);
      });
      vi.spyOn(ckbCollector, 'getLiveCell').mockImplementation((outPoint) => {
        const outPointsString = JSON.stringify(outPoint);
        return Promise.resolve(sender.liveCellByOutPoint[outPointsString]);
      });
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

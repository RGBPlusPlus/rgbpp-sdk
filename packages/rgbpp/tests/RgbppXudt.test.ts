import { describe, expect, it, vi, afterEach } from 'vitest';
import { bitcoin, encodeUtxoId } from '@rgbpp-sdk/btc';
import {
  CellDepsObject,
  getBtcTimeLockDep,
  getRgbppLockDep,
  getUniqueTypeDep,
  getUtxoAirdropBadgeTypeDep,
  getXudtDep,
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
    const bob = mocked.receiver;
    const xudtTypeArgs = mocked.xudtTypeArgs;

    const buildTransferAll = async (vendorCellDeps: CellDepsObject) => {
      // Mock service responses
      vi.spyOn(btcSource, 'getUtxo').mockImplementation((txid: string, vout: number) => {
        const utxoId = encodeUtxoId(txid, vout);
        if (alice.utxosByUtxoId[utxoId]) {
          return Promise.resolve(alice.utxosByUtxoId[utxoId]);
        }
        return Promise.resolve(undefined);
      });
      vi.spyOn(btcSource.service, 'getBtcUtxos').mockImplementation((address: string) => {
        if (address === alice.account.address) {
          return Promise.resolve(alice.btcUtxos);
        }
        if (address === bob.account.address) {
          return Promise.resolve(bob.btcUtxos);
        }
        return Promise.resolve([]);
      });
      vi.spyOn(btcSource.service, 'getRgbppAssetsByBtcAddress').mockImplementation((address: string) => {
        if (address === alice.account.address) {
          return Promise.resolve(alice.rgbppCells);
        }
        return Promise.resolve([]);
      });
      vi.spyOn(btcSource.service, 'getRgbppAssetsByBtcUtxo').mockImplementation((txid, vout) => {
        const utxoId = encodeUtxoId(txid, vout);
        if (alice.rgbppCellsByUtxoId[utxoId]) {
          return Promise.resolve(alice.rgbppCellsByUtxoId[utxoId]);
        }
        return Promise.resolve([]);
      });
      vi.spyOn(ckbCollector, 'getCells').mockImplementation(({ lock }) => {
        if (!lock) {
          return Promise.resolve([]);
        }
        const lockHash = bytes.hexify(blockchain.Script.pack(lock));
        if (alice.rgbppCellsByLockHash[lockHash]) {
          return Promise.resolve(alice.rgbppCellsByLockHash[lockHash]);
        }
        return Promise.resolve([]);
      });
      vi.spyOn(ckbCollector, 'getLiveCells').mockImplementation((outPoints) => {
        const outPointsString = btoa(JSON.stringify(outPoints));
        for (const record of alice.liveCellsByOutPoints) {
          const aliceOutPointsString = btoa(JSON.stringify(record.outPoints));
          if (outPointsString === aliceOutPointsString) {
            return Promise.resolve(record.liveCells);
          }
        }
        return Promise.resolve([]);
      });
      vi.spyOn(ckbCollector, 'getLiveCell').mockImplementation((outPoint) => {
        const outPointsString = JSON.stringify(outPoint);
        return Promise.resolve(alice.liveCellByOutPoint[outPointsString]);
      });
      // The recorded PSBTs contain no paymaster output
      vi.spyOn(btcSource, 'getPaymasterOutput').mockResolvedValue(undefined);

      // Transfer all assets from alice to bob
      return buildRgbppTransferAllTxs({
        ckb: {
          xudtTypeArgs,
          collector: ckbCollector,
          vendorCellDeps,
        },
        btc: {
          assetAddresses: [alice.account.address],
          fromAddress: bob.account.address,
          toAddress: bob.account.address,
          dataSource: btcSource,
          feeRate: 1,
          pubkeyMap: {
            [alice.account.address]: alice.account.pubkey,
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

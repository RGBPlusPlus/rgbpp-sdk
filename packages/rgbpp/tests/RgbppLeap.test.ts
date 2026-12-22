import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  Utxo,
  addressToScriptPublicKeyHex,
  createSendRgbppUtxosBuilder,
  getAddressType,
  networkTypeToConfig,
} from '@rgbpp-sdk/btc';
import {
  CellDepsObject,
  IndexerCell,
  append0x,
  buildRgbppLockArgs,
  genBtcJumpCkbVirtualTx,
  genBtcTransferCkbVirtualTx,
  genRgbppLockScript,
  getBtcTimeLockDep,
  getRgbppLockDep,
  getUniqueTypeDep,
  getUtxoAirdropBadgeTypeDep,
  getXudtDep,
  getXudtTypeScript,
  isRgbppLockCell,
  u128ToLe,
  unpackRgbppLockArgs,
} from '@rgbpp-sdk/ckb';
import { bytes } from '@ckb-lumos/codec';
import { blockchain } from '@ckb-lumos/base';
import { scriptToAddress } from '@nervosnetwork/ckb-sdk-utils';
import { BtcApiUtxo } from '@rgbpp-sdk/service';
import { btcNetworkType, btcSource, ckbCollector, isMainnet } from './shared/env';

// The status of a confirmed UTXO as the service returns it: without block_hash and block_time, which the type requires
const confirmedStatus = { confirmed: true, block_height: 1 } as BtcApiUtxo['status'];

describe('RGB++ output binding', () => {
  // One BTC UTXO of the sender holds a target xUDT cell and two cells of another xUDT
  const from = 'tb1qj7mns0muzz6pt2yk8a9ntsd055zllumxhksu9y';
  const paymaster = { address: 'tb1qm06rvrq8jyyckzc5v709u7qpthel9j4d9f7nh3', value: 10000 };
  const rgbppUtxoValue = networkTypeToConfig(btcNetworkType).rgbppUtxoDustLimit;

  const rgbppUtxo: Utxo = {
    txid: 'aa'.repeat(32),
    vout: 1,
    value: rgbppUtxoValue,
    address: from,
    addressType: getAddressType(from),
    scriptPk: addressToScriptPublicKeyHex(from, btcNetworkType),
  };
  const rgbppLockArgs = buildRgbppLockArgs(rgbppUtxo.vout, rgbppUtxo.txid);

  const amount = 1000n;
  const targetType: CKBComponents.Script = { ...getXudtTypeScript(isMainnet), args: `0x${'01'.repeat(32)}` };
  const otherType: CKBComponents.Script = { ...getXudtTypeScript(isMainnet), args: `0x${'02'.repeat(32)}` };
  const rgbppCell = (type: CKBComponents.Script, id: number): IndexerCell => ({
    blockNumber: '0x0',
    txIndex: '0x0',
    outPoint: { txHash: `0x${id.toString(16).padStart(64, '0')}`, index: '0x0' },
    output: { capacity: '0x5e3ff5d00', lock: genRgbppLockScript(rgbppLockArgs, isMainnet), type },
    outputData: append0x(u128ToLe(amount)),
  });
  const cells = [rgbppCell(targetType, 1), rgbppCell(otherType, 2), rgbppCell(otherType, 3)];
  const xudtTypeBytes = bytes.hexify(blockchain.Script.pack(targetType));
  const toCkbAddress = scriptToAddress(
    {
      codeHash: '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8',
      hashType: 'type',
      args: `0x${'03'.repeat(20)}`,
    },
    isMainnet,
  );
  // Offline, with the SDK's built-in cell deps
  const vendorCellDeps: CellDepsObject = {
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
    utxoAirdropBadge: { testnet: getUtxoAirdropBadgeTypeDep(false), mainnet: getUtxoAirdropBadgeTypeDep(true) },
    compatibleXudt: {},
  };

  const builders = {
    genBtcTransferCkbVirtualTx: (transferAmount: bigint) =>
      genBtcTransferCkbVirtualTx({
        collector: ckbCollector,
        xudtTypeBytes,
        rgbppLockArgsList: [rgbppLockArgs],
        transferAmount,
        isMainnet,
        vendorCellDeps,
      }),
    genBtcJumpCkbVirtualTx: (transferAmount: bigint) =>
      genBtcJumpCkbVirtualTx({
        collector: ckbCollector,
        xudtTypeBytes,
        rgbppLockArgsList: [rgbppLockArgs],
        transferAmount,
        toCkbAddress,
        isMainnet,
        vendorCellDeps,
      }),
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe.each(Object.entries(builders))('%s', (_, build) => {
    it.each([
      ['full', amount],
      ['partial', amount / 2n],
    ])('binds each RGB++ output of a %s transfer to its own BTC output', async (_, transferAmount) => {
      const liveCells = new Map(
        cells.map((cell) => [
          JSON.stringify(cell.outPoint),
          { output: cell.output, data: { content: cell.outputData, hash: '' } },
        ]),
      );
      vi.spyOn(ckbCollector, 'getCells').mockResolvedValue(cells);
      vi.spyOn(ckbCollector, 'getLiveCells').mockImplementation((outPoints) =>
        Promise.resolve(outPoints.map((outPoint) => liveCells.get(JSON.stringify(outPoint))!)),
      );
      vi.spyOn(ckbCollector, 'getLiveCell').mockImplementation((outPoint) =>
        Promise.resolve(liveCells.get(JSON.stringify(outPoint))!),
      );
      vi.spyOn(btcSource, 'getUtxo').mockImplementation((txid, vout) =>
        Promise.resolve(txid.replace(/^0x/, '') === rgbppUtxo.txid && vout === rgbppUtxo.vout ? rgbppUtxo : undefined),
      );
      vi.spyOn(btcSource, 'getPaymasterOutput').mockResolvedValue(paymaster);
      vi.spyOn(btcSource.service, 'getBtcUtxos').mockResolvedValue([
        {
          txid: 'bb'.repeat(32),
          vout: 0,
          value: 100000,
          status: confirmedStatus,
        },
      ]);

      const { ckbRawTx, commitment, needPaymasterCell } = await build(transferAmount);
      const { builder } = await createSendRgbppUtxosBuilder({
        ckbVirtualTx: ckbRawTx,
        commitment,
        needPaymaster: needPaymasterCell,
        ckbCollector,
        source: btcSource,
        from,
        feeRate: 1,
      });
      const btcOutputs = builder.toPsbt().txOutputs;

      // The two cells of the other xUDT are preserved in RGB++ lock outputs
      const rgbppOutputs = ckbRawTx.outputs.filter((output) => isRgbppLockCell(output, isMainnet));
      expect(rgbppOutputs.filter((output) => output.type?.args === otherType.args)).toHaveLength(2);

      // Each RGB++ lock output is bound to a BTC output of its own that carries the RGB++ UTXO value,
      // and none of them to the commitment, the paymaster or the BTC change output
      const boundVouts = rgbppOutputs.map((output) => unpackRgbppLockArgs(output.lock.args).outIndex);
      expect(new Set(boundVouts).size).toBe(rgbppOutputs.length);
      for (const vout of boundVouts) {
        expect(btcOutputs[vout]?.address).toBe(from);
        expect(btcOutputs[vout]?.value).toBe(rgbppUtxoValue);
      }
      const paymasterVout = btcOutputs.findIndex((output) => output.address === paymaster.address);
      expect(paymasterVout >= 0).toBe(needPaymasterCell);
      expect(boundVouts).not.toContain(paymasterVout);
      expect(boundVouts).toEqual(rgbppOutputs.map((_, index) => index + 1));
    });
  });

  // The CKB builder compares scripts ignoring the hex case, and so must the BTC builder:
  // a CKB input it does not recognize as an RGB++ cell gets no BTC input
  it('spends the BTC UTXO of every RGB++ input, whatever the case of the lock code hash', async () => {
    const otherUtxo: Utxo = { ...rgbppUtxo, txid: 'cc'.repeat(32), vout: 0 };
    const otherLockArgs = buildRgbppLockArgs(otherUtxo.vout, otherUtxo.txid);
    const lowerCaseCell = rgbppCell(targetType, 1);
    const upperCaseLock = genRgbppLockScript(otherLockArgs, isMainnet);
    upperCaseLock.codeHash = `0x${upperCaseLock.codeHash.slice(2).toUpperCase()}`;
    const upperCaseCell = { ...rgbppCell(targetType, 2), output: { ...lowerCaseCell.output, lock: upperCaseLock } };
    const lockCells = [lowerCaseCell, upperCaseCell];
    const utxos = [rgbppUtxo, otherUtxo];

    const liveCells = new Map(
      lockCells.map((cell) => [
        JSON.stringify(cell.outPoint),
        { output: cell.output, data: { content: cell.outputData, hash: '' } },
      ]),
    );
    vi.spyOn(ckbCollector, 'getCells').mockImplementation(({ lock }) =>
      Promise.resolve(lockCells.filter((cell) => cell.output.lock.args === lock?.args)),
    );
    vi.spyOn(ckbCollector, 'getLiveCells').mockImplementation((outPoints) =>
      Promise.resolve(outPoints.map((outPoint) => liveCells.get(JSON.stringify(outPoint))!)),
    );
    vi.spyOn(ckbCollector, 'getLiveCell').mockImplementation((outPoint) =>
      Promise.resolve(liveCells.get(JSON.stringify(outPoint))!),
    );
    vi.spyOn(btcSource, 'getUtxo').mockImplementation((txid, vout) =>
      Promise.resolve(utxos.find((utxo) => utxo.txid === txid.replace(/^0x/, '') && utxo.vout === vout)),
    );
    vi.spyOn(btcSource, 'getPaymasterOutput').mockResolvedValue(paymaster);
    vi.spyOn(btcSource.service, 'getBtcUtxos').mockResolvedValue([
      { txid: 'bb'.repeat(32), vout: 0, value: 100000, status: confirmedStatus },
    ]);

    const { ckbRawTx, commitment, needPaymasterCell } = await genBtcTransferCkbVirtualTx({
      collector: ckbCollector,
      xudtTypeBytes,
      rgbppLockArgsList: [rgbppLockArgs, otherLockArgs],
      transferAmount: amount * 2n,
      isMainnet,
      vendorCellDeps,
    });
    expect(ckbRawTx.inputs).toHaveLength(2);

    const { builder } = await createSendRgbppUtxosBuilder({
      ckbVirtualTx: ckbRawTx,
      commitment,
      needPaymaster: needPaymasterCell,
      ckbCollector,
      source: btcSource,
      from,
      feeRate: 1,
    });
    const btcInputs = builder.inputs.map((input) => `${input.utxo.txid}:${input.utxo.vout}`);
    for (const utxo of utxos) {
      expect(btcInputs).toContain(`${utxo.txid}:${utxo.vout}`);
    }
  });
});

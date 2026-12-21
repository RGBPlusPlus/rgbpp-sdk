import { describe, it, expect, vi, afterEach } from 'vitest';
import { scriptToAddress, serializeScript } from '@nervosnetwork/ckb-sdk-utils';
import { Collector } from '../collector';
import { OfflineCollector } from '../collector/offline';
import { IndexerCell } from '../types';
import {
  CellDepsObject,
  buildRgbppLockArgs,
  fetchTypeIdCellDeps,
  genRgbppLockScript,
  isRgbppLockCell,
  u128ToLe,
  unpackRgbppLockArgs,
} from '../utils';
import {
  getBtcTimeLockDep,
  getRgbppLockDep,
  getUniqueTypeDep,
  getUtxoAirdropBadgeTypeDep,
  getXudtDep,
  getXudtTypeScript,
  RGBPP_TX_INPUTS_MAX_LENGTH,
  RGBPP_WITNESS_PLACEHOLDER,
} from '../constants';
import { genBtcBatchTransferCkbVirtualTx, genBtcTransferCkbVirtualTx } from './btc-transfer';
import { RgbppCkbTxInputsExceededError, RgbppUtxoBindMultiTypeAssetsError } from '../error';
import { genBtcJumpCkbVirtualTx } from './btc-jump-ckb';

const isMainnet = false;
const CUSTOM_CODE_HASH = `0x${'33'.repeat(32)}`;
// A code hash a caller may provide in upper case
const MIXED_CASE_CODE_HASH = `0x${'AB'.repeat(32)}`;
const args = `0x${'01'.repeat(32)}`;
const standardXudtType: CKBComponents.Script = { ...getXudtTypeScript(isMainnet), args };
const customXudtType: CKBComponents.Script = { codeHash: CUSTOM_CODE_HASH, hashType: 'type', args };

const standardXudtDep = getXudtDep(isMainnet);
const customXudtDep: CKBComponents.CellDep = {
  outPoint: { txHash: `0x${'44'.repeat(32)}`, index: '0x0' },
  depType: 'code',
};
// A dep group that holds both the standard xUDT and a compatible xUDT
const sharedDepGroup: CKBComponents.CellDep = {
  outPoint: { txHash: `0x${'66'.repeat(32)}`, index: '0x0' },
  depType: 'depGroup',
};
const vendorCellDeps: CellDepsObject = {
  rgbpp: { mainnet: getRgbppLockDep(true), testnet: getRgbppLockDep(false), signet: getRgbppLockDep(false, 'Signet') },
  btcTime: {
    mainnet: getBtcTimeLockDep(true),
    testnet: getBtcTimeLockDep(false),
    signet: getBtcTimeLockDep(false, 'Signet'),
  },
  xudt: { testnet: standardXudtDep },
  unique: { testnet: getUniqueTypeDep(false) },
  utxoAirdropBadge: { testnet: getUtxoAirdropBadgeTypeDep(false), mainnet: getUtxoAirdropBadgeTypeDep(true) },
  compatibleXudt: { [CUSTOM_CODE_HASH]: customXudtDep },
};

// All cells are bound to the same BTC UTXO
const rgbppLockArgs = buildRgbppLockArgs(1, `0x${'aa'.repeat(32)}`);
const amount = BigInt(1000);
const rgbppCell = (type: CKBComponents.Script, id: number): IndexerCell => ({
  blockNumber: '0x0',
  txIndex: '0x0',
  outPoint: { txHash: `0x${id.toString(16).padStart(64, '0')}`, index: '0x0' },
  output: { capacity: '0x5e3ff5d00', lock: genRgbppLockScript(rgbppLockArgs, isMainnet), type },
  outputData: `0x${u128ToLe(amount)}`,
});

// A cell with CKB only, bound to the same BTC UTXO
const cellWithoutType = (id: number): IndexerCell => {
  const cell = rgbppCell(standardXudtType, id);
  return { ...cell, output: { capacity: cell.output.capacity, lock: cell.output.lock }, outputData: '0x' };
};
const upperCaseHex = (hex: string) => `0x${hex.slice(2).toUpperCase()}`;

const toCkbAddress = scriptToAddress(
  {
    codeHash: '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8',
    hashType: 'type',
    args: `0x${'02'.repeat(20)}`,
  },
  isMainnet,
);

// A collector whose getCells() filters by the type script, as the indexer does
const collectorWith = (cells: IndexerCell[]) => {
  const collector = new Collector({ ckbNodeUrl: 'http://localhost:1', ckbIndexerUrl: 'http://localhost:1' });
  vi.spyOn(collector, 'getCells').mockImplementation(({ type }) =>
    Promise.resolve(
      cells.filter(
        (cell) => !type || (cell.output.type && serializeScript(cell.output.type) === serializeScript(type)),
      ),
    ),
  );
  return collector;
};

const builders = {
  genBtcTransferCkbVirtualTx: (
    collector: Collector,
    target: CKBComponents.Script | string,
    cellDeps = vendorCellDeps,
    transferAmount = amount,
  ) =>
    genBtcTransferCkbVirtualTx({
      collector,
      xudtTypeBytes: typeof target === 'string' ? target : serializeScript(target),
      rgbppLockArgsList: [rgbppLockArgs],
      transferAmount,
      isMainnet,
      vendorCellDeps: cellDeps,
    }),
  genBtcJumpCkbVirtualTx: (
    collector: Collector,
    target: CKBComponents.Script | string,
    cellDeps = vendorCellDeps,
    transferAmount = amount,
  ) =>
    genBtcJumpCkbVirtualTx({
      collector,
      xudtTypeBytes: typeof target === 'string' ? target : serializeScript(target),
      rgbppLockArgsList: [rgbppLockArgs],
      transferAmount,
      toCkbAddress,
      isMainnet,
      vendorCellDeps: cellDeps,
    }),
};

describe.each(Object.entries(builders))('%s with non-target xUDT cells', (_, build) => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('includes the cell dep of a preserved compatible xUDT cell when the target is the standard xUDT', async () => {
    const cells = [rgbppCell(standardXudtType, 1), rgbppCell(customXudtType, 2), rgbppCell(customXudtType, 3)];
    const { ckbRawTx } = await build(collectorWith(cells), standardXudtType);

    // The compatible cells are consumed and re-created
    expect(ckbRawTx.inputs).toHaveLength(3);
    expect(ckbRawTx.outputs.filter((output) => output.type?.codeHash === CUSTOM_CODE_HASH)).toHaveLength(2);

    expect(ckbRawTx.cellDeps).toContainEqual(standardXudtDep);
    expect(ckbRawTx.cellDeps.filter((dep) => dep.outPoint?.txHash === customXudtDep.outPoint?.txHash)).toEqual([
      customXudtDep,
    ]);
  });

  it('includes the standard xUDT cell dep of a preserved cell when the target is a compatible xUDT', async () => {
    const cells = [rgbppCell(customXudtType, 1), rgbppCell(standardXudtType, 2)];
    const { ckbRawTx } = await build(collectorWith(cells), customXudtType);

    expect(ckbRawTx.inputs).toHaveLength(2);
    expect(ckbRawTx.cellDeps).toContainEqual(customXudtDep);
    expect(ckbRawTx.cellDeps).toContainEqual(standardXudtDep);
  });

  it('adds a dep group shared by the standard and a compatible xUDT once', async () => {
    const cells = [rgbppCell(standardXudtType, 1), rgbppCell(customXudtType, 2)];
    const sharedDeps = { ...vendorCellDeps, compatibleXudt: { [CUSTOM_CODE_HASH]: { ...sharedDepGroup } } };
    sharedDeps.xudt = { testnet: sharedDepGroup };
    const { ckbRawTx } = await build(collectorWith(cells), standardXudtType, sharedDeps);

    expect(ckbRawTx.cellDeps.filter((dep) => dep.outPoint?.txHash === sharedDepGroup.outPoint?.txHash)).toEqual([
      sharedDepGroup,
    ]);
  });

  // The BTC transaction has the commitment at vout 0, then one output for each RGB++ lock output of the
  // CKB transaction, in order (BTC time lock outputs have none), so the RGB++ lock outputs must be bound to 1, 2, ...
  it.each([
    ['full', amount],
    ['partial', amount / BigInt(2)],
  ])('binds the RGB++ outputs to consecutive BTC outputs in a %s transfer', async (_, transferAmount) => {
    const cells = [rgbppCell(standardXudtType, 1), rgbppCell(customXudtType, 2), rgbppCell(customXudtType, 3)];
    const { ckbRawTx } = await build(collectorWith(cells), standardXudtType, vendorCellDeps, transferAmount);

    const rgbppOutputs = ckbRawTx.outputs.filter((output) => isRgbppLockCell(output, isMainnet));
    expect(rgbppOutputs.filter((output) => output.type?.codeHash === CUSTOM_CODE_HASH)).toHaveLength(2);
    expect(rgbppOutputs.map((output) => unpackRgbppLockArgs(output.lock.args).outIndex)).toEqual(
      rgbppOutputs.map((_, index) => index + 1),
    );
  });

  it('finds the cell dep of a compatible xUDT whatever the case of its code hash', async () => {
    // The cell has the code hash in lower case, the caller provides it in upper case
    const mixedCaseType = { ...customXudtType, codeHash: MIXED_CASE_CODE_HASH.toLowerCase() };
    const cells = [rgbppCell(standardXudtType, 1), rgbppCell(mixedCaseType, 2)];
    const upperCaseDeps = { ...vendorCellDeps, compatibleXudt: { [MIXED_CASE_CODE_HASH]: customXudtDep } };
    const { ckbRawTx } = await build(collectorWith(cells), standardXudtType, upperCaseDeps);

    expect(ckbRawTx.cellDeps).toContainEqual(customXudtDep);
  });

  it('counts the non-target cells in the inputs limit', async () => {
    const nonTargetCells = (count: number) =>
      Array.from({ length: count }, (_, index) => rgbppCell(customXudtType, index + 2));

    const allowed = [rgbppCell(standardXudtType, 1), ...nonTargetCells(RGBPP_TX_INPUTS_MAX_LENGTH - 1)];
    const { ckbRawTx } = await build(collectorWith(allowed), standardXudtType);
    expect(ckbRawTx.inputs).toHaveLength(RGBPP_TX_INPUTS_MAX_LENGTH);

    const exceeded = [rgbppCell(standardXudtType, 1), ...nonTargetCells(RGBPP_TX_INPUTS_MAX_LENGTH)];
    await expect(build(collectorWith(exceeded), standardXudtType)).rejects.toBeInstanceOf(
      RgbppCkbTxInputsExceededError,
    );
  });

  it('rejects a BTC UTXO that is also bound to a cell without a type script', async () => {
    const cells = [rgbppCell(standardXudtType, 1), cellWithoutType(2)];
    await expect(build(collectorWith(cells), standardXudtType)).rejects.toBeInstanceOf(
      RgbppUtxoBindMultiTypeAssetsError,
    );
  });

  it('accepts the xUDT type script in upper-case hex', async () => {
    const cells = [rgbppCell(standardXudtType, 1), rgbppCell(customXudtType, 2)];
    const { ckbRawTx } = await build(collectorWith(cells), upperCaseHex(serializeScript(standardXudtType)));
    expect(ckbRawTx.inputs).toHaveLength(2);
  });

  it('preserves the non-target cells that an offline collector provides', async () => {
    const cells = [rgbppCell(standardXudtType, 1), rgbppCell(customXudtType, 2)];
    const { ckbRawTx } = await build(new OfflineCollector(cells), standardXudtType);
    expect(ckbRawTx.inputs).toHaveLength(2);
    expect(ckbRawTx.outputs.filter((output) => output.type?.codeHash === CUSTOM_CODE_HASH)).toHaveLength(1);
  });

  it('keeps the cell deps unchanged when there are no non-target cells', async () => {
    const { ckbRawTx } = await build(collectorWith([rgbppCell(standardXudtType, 1)]), standardXudtType);

    expect(ckbRawTx.cellDeps).toContainEqual(standardXudtDep);
    expect(ckbRawTx.cellDeps).not.toContainEqual(customXudtDep);
  });
});

describe('genBtcTransferCkbVirtualTx with noMergeOutputCells', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const build = (cells: IndexerCell[]) =>
    genBtcTransferCkbVirtualTx({
      collector: collectorWith(cells),
      xudtTypeBytes: serializeScript(standardXudtType),
      rgbppLockArgsList: [rgbppLockArgs],
      transferAmount: amount,
      isMainnet,
      noMergeOutputCells: true,
      vendorCellDeps,
    });

  it('counts the target and the non-target cells in the inputs limit', async () => {
    const cellsOf = (targets: number, others: number) => [
      ...Array.from({ length: targets }, (_, index) => rgbppCell(standardXudtType, index + 1)),
      ...Array.from({ length: others }, (_, index) => rgbppCell(customXudtType, targets + index + 1)),
    ];

    const { ckbRawTx } = await build(cellsOf(30, RGBPP_TX_INPUTS_MAX_LENGTH - 30));
    expect(ckbRawTx.inputs).toHaveLength(RGBPP_TX_INPUTS_MAX_LENGTH);

    await expect(build(cellsOf(RGBPP_TX_INPUTS_MAX_LENGTH + 1, 0))).rejects.toBeInstanceOf(
      RgbppCkbTxInputsExceededError,
    );
    await expect(build(cellsOf(30, RGBPP_TX_INPUTS_MAX_LENGTH - 29))).rejects.toBeInstanceOf(
      RgbppCkbTxInputsExceededError,
    );
  });
});

describe('genBtcBatchTransferCkbVirtualTx', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const build = (
    cells: IndexerCell[],
    {
      collector = collectorWith(cells),
      xudtTypeBytes = serializeScript(standardXudtType),
      lockArgsList = [rgbppLockArgs],
    } = {},
  ) =>
    genBtcBatchTransferCkbVirtualTx({
      collector,
      xudtTypeBytes,
      rgbppLockArgsList: lockArgsList,
      rgbppReceivers: [{ toBtcAddress: 'tb1qm06rvrq8jyyckzc5v709u7qpthel9j4d9f7nh3', transferAmount: amount }],
      isMainnet,
      vendorCellDeps,
    });

  // The BTC transaction spends the whole UTXO, so a cell left out of the CKB transaction would stay bound to a spent UTXO
  it('rejects a BTC UTXO that is also bound to another asset', async () => {
    const cells = [rgbppCell(standardXudtType, 1), rgbppCell(customXudtType, 2)];
    await expect(build(cells)).rejects.toBeInstanceOf(RgbppUtxoBindMultiTypeAssetsError);

    const sameCodeHashOtherArgs = { ...standardXudtType, args: `0x${'02'.repeat(32)}` };
    await expect(build([rgbppCell(standardXudtType, 1), rgbppCell(sameCodeHashOtherArgs, 2)])).rejects.toBeInstanceOf(
      RgbppUtxoBindMultiTypeAssetsError,
    );
  });

  it('rejects a BTC UTXO that is also bound to a cell without a type script', async () => {
    const cells = [rgbppCell(standardXudtType, 1), cellWithoutType(2)];
    await expect(build(cells)).rejects.toBeInstanceOf(RgbppUtxoBindMultiTypeAssetsError);
  });

  it('rejects other assets that an offline collector provides', async () => {
    const cells = [rgbppCell(standardXudtType, 1), rgbppCell(customXudtType, 2)];
    await expect(build(cells, { collector: new OfflineCollector(cells) })).rejects.toBeInstanceOf(
      RgbppUtxoBindMultiTypeAssetsError,
    );
  });

  it('uses the cells of a BTC UTXO once when its lock args are passed twice', async () => {
    const cells = [rgbppCell(standardXudtType, 1)];
    const { ckbRawTx, rgbppChangeOutIndex } = await build(cells, { lockArgsList: [rgbppLockArgs, rgbppLockArgs] });

    expect(ckbRawTx.inputs).toHaveLength(1);
    // The whole amount is transferred, so there is no change
    expect(rgbppChangeOutIndex).toBe(-1);
    expect(ckbRawTx.outputs).toHaveLength(1);
  });

  it('accepts the xUDT type script in upper-case hex', async () => {
    const cells = [rgbppCell(standardXudtType, 1)];
    const { ckbRawTx } = await build(cells, { xudtTypeBytes: upperCaseHex(serializeScript(standardXudtType)) });
    expect(ckbRawTx.inputs).toHaveLength(1);
  });

  it('builds when the BTC UTXO is bound to the target xUDT only', async () => {
    const { ckbRawTx } = await build([rgbppCell(standardXudtType, 1), rgbppCell(standardXudtType, 2)]);
    expect(ckbRawTx.inputs).toHaveLength(2);
  });
});

// The same BTC UTXO or cell given more than once must not add the same CKB input twice:
// the amount would be counted twice, and the BTC transaction could still be built
describe.each(
  Object.entries({
    genBtcTransferCkbVirtualTx: (collector: Collector, rgbppLockArgsList: string[]) =>
      genBtcTransferCkbVirtualTx({
        collector,
        xudtTypeBytes: serializeScript(standardXudtType),
        rgbppLockArgsList,
        transferAmount: amount,
        isMainnet,
        vendorCellDeps,
      }),
    genBtcJumpCkbVirtualTx: (collector: Collector, rgbppLockArgsList: string[]) =>
      genBtcJumpCkbVirtualTx({
        collector,
        xudtTypeBytes: serializeScript(standardXudtType),
        rgbppLockArgsList,
        transferAmount: amount,
        toCkbAddress,
        isMainnet,
        vendorCellDeps,
      }),
    genBtcBatchTransferCkbVirtualTx: (collector: Collector, rgbppLockArgsList: string[]) =>
      genBtcBatchTransferCkbVirtualTx({
        collector,
        xudtTypeBytes: serializeScript(standardXudtType),
        rgbppLockArgsList,
        rgbppReceivers: [{ toBtcAddress: 'tb1qm06rvrq8jyyckzc5v709u7qpthel9j4d9f7nh3', transferAmount: amount }],
        isMainnet,
        vendorCellDeps,
      }),
  }),
)('%s with duplicate lock args or cells', (_, build) => {
  const cell = rgbppCell(standardXudtType, 1);

  // The whole amount of the only cell is transferred, so there is one input and no xUDT change
  const expectSingleInput = (ckbRawTx: CKBComponents.RawTransaction) => {
    expect(ckbRawTx.inputs).toHaveLength(1);
    expect(ckbRawTx.outputs).toHaveLength(1);
  };

  it.each([
    ['the same lock args', rgbppLockArgs],
    ['lock args in another case', upperCaseHex(rgbppLockArgs)],
    ['lock args without the 0x prefix', rgbppLockArgs.slice(2)],
  ])('uses the cells of a BTC UTXO once with %s', async (_, duplicate) => {
    const { ckbRawTx } = await build(new OfflineCollector([cell]), [rgbppLockArgs, duplicate]);
    expectSingleInput(ckbRawTx);
  });

  it('uses a cell once when the collector returns it twice', async () => {
    const sameCell = { ...cell, outPoint: { txHash: upperCaseHex(cell.outPoint.txHash), index: '0x00' } };
    const collector = new Collector({ ckbNodeUrl: 'http://localhost:1', ckbIndexerUrl: 'http://localhost:1' });
    vi.spyOn(collector, 'getCells').mockResolvedValue([cell, sameCell]);

    const { ckbRawTx } = await build(collector, [rgbppLockArgs]);
    expectSingleInput(ckbRawTx);
    vi.restoreAllMocks();
  });

  it('gives one witness to the cells of a BTC UTXO, whatever the case of their lock args', async () => {
    const other = rgbppCell(standardXudtType, 2);
    const upperCaseArgs = { ...other.output.lock, args: upperCaseHex(other.output.lock.args) };
    const sameUtxoCell = { ...other, output: { ...other.output, lock: upperCaseArgs } };

    const { ckbRawTx } = await build(new OfflineCollector([cell, sameUtxoCell]), [rgbppLockArgs]);
    expect(ckbRawTx.inputs).toHaveLength(2);
    expect(ckbRawTx.witnesses).toEqual([RGBPP_WITNESS_PLACEHOLDER, '0x']);
  });

  it('uses a cell once when an offline collector is given it twice', async () => {
    const { ckbRawTx } = await build(new OfflineCollector([cell, { ...cell }]), [rgbppLockArgs]);
    expectSingleInput(ckbRawTx);
  });

  // The out point of the kept cell becomes an input: it must be valid whatever form the cell was given in
  it.each([
    ['an offline collector', (cells: IndexerCell[]) => new OfflineCollector(cells)],
    [
      'a collector',
      (cells: IndexerCell[]) => {
        const collector = new Collector({ ckbNodeUrl: 'http://localhost:1', ckbIndexerUrl: 'http://localhost:1' });
        vi.spyOn(collector, 'getCells').mockResolvedValue(cells);
        return collector;
      },
    ],
  ])('builds a valid input when %s returns the out point with the 0X prefix first', async (_, collectorOf) => {
    const prefixInUpperCase = {
      ...cell,
      outPoint: { txHash: `0X${cell.outPoint.txHash.slice(2).toUpperCase()}`, index: '0X00' },
    };

    const { ckbRawTx, commitment } = await build(collectorOf([prefixInUpperCase, cell]), [rgbppLockArgs]);

    expectSingleInput(ckbRawTx);
    expect(ckbRawTx.inputs[0].previousOutput).toEqual(cell.outPoint);
    expect(commitment).toHaveLength(64);
    vi.restoreAllMocks();
  });
});

describe('fetchTypeIdCellDeps with compatible xUDTs', () => {
  const OTHER_CODE_HASH = `0x${'55'.repeat(32)}`;

  it('adds a dep group shared by the standard and a compatible xUDT once', async () => {
    const deps = {
      ...vendorCellDeps,
      xudt: { testnet: sharedDepGroup },
      compatibleXudt: { [CUSTOM_CODE_HASH]: { ...sharedDepGroup, outPoint: { ...sharedDepGroup.outPoint! } } },
    };
    const cellDeps = await fetchTypeIdCellDeps(
      isMainnet,
      { xudt: true, compatibleXudtCodeHashes: [CUSTOM_CODE_HASH] },
      undefined,
      deps,
    );
    expect(cellDeps).toEqual([sharedDepGroup]);
  });

  it('returns normalized out points, and treats equivalent out points as the same cell dep', async () => {
    // The same dep group, with the out point written in another form
    const { txHash, index } = sharedDepGroup.outPoint!;
    const otherForm = { txHash: `0X${txHash.slice(2).toUpperCase()}`, index: `0X0${index.slice(2)}` };
    const deps = {
      ...vendorCellDeps,
      xudt: { testnet: { ...sharedDepGroup, outPoint: otherForm } },
      compatibleXudt: { [CUSTOM_CODE_HASH]: sharedDepGroup },
    };
    const cellDeps = await fetchTypeIdCellDeps(
      isMainnet,
      { xudt: true, compatibleXudtCodeHashes: [CUSTOM_CODE_HASH] },
      undefined,
      deps,
    );
    expect(cellDeps).toEqual([sharedDepGroup]);
  });

  it('keeps cell deps with the same out point but different dep types', async () => {
    const asCode: CKBComponents.CellDep = { ...sharedDepGroup, depType: 'code' };
    const deps = {
      ...vendorCellDeps,
      xudt: { testnet: sharedDepGroup },
      compatibleXudt: { [CUSTOM_CODE_HASH]: asCode },
    };
    const cellDeps = await fetchTypeIdCellDeps(
      isMainnet,
      { xudt: true, compatibleXudtCodeHashes: [CUSTOM_CODE_HASH] },
      undefined,
      deps,
    );
    expect(cellDeps).toEqual([sharedDepGroup, asCode]);
  });

  it('adds a cell dep shared by several code hashes once', async () => {
    const deps = {
      ...vendorCellDeps,
      compatibleXudt: { [CUSTOM_CODE_HASH]: customXudtDep, [OTHER_CODE_HASH]: { ...customXudtDep } },
    };
    const cellDeps = await fetchTypeIdCellDeps(
      isMainnet,
      { compatibleXudtCodeHashes: [CUSTOM_CODE_HASH, OTHER_CODE_HASH, CUSTOM_CODE_HASH] },
      undefined,
      deps,
    );
    expect(cellDeps).toEqual([customXudtDep]);
  });

  it('matches code hashes case-insensitively', async () => {
    const lowerCase = MIXED_CASE_CODE_HASH.toLowerCase();
    const selected = { compatibleXudtCodeHashes: [lowerCase, MIXED_CASE_CODE_HASH] };
    for (const key of [lowerCase, MIXED_CASE_CODE_HASH]) {
      const deps = { ...vendorCellDeps, compatibleXudt: { [key]: customXudtDep } };
      await expect(fetchTypeIdCellDeps(isMainnet, selected, undefined, deps)).resolves.toEqual([customXudtDep]);
    }
  });

  it('throws when a compatible xUDT has no cell dep', async () => {
    await expect(
      fetchTypeIdCellDeps(
        isMainnet,
        { compatibleXudtCodeHashes: [CUSTOM_CODE_HASH, OTHER_CODE_HASH] },
        undefined,
        vendorCellDeps,
      ),
    ).rejects.toThrow('The specific compatible xUDT cell deps are not found');
  });
});

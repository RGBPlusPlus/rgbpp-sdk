import { describe, it, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import { CellDepsObject, CompatibleXUDTRegistry } from './cell-dep';
import { isUDTTypeSupported } from './ckb-tx';
import { genBtcTimeLockArgs, isOfflineMode } from './rgbpp';
import { COMPATIBLE_XUDT_TYPE_SCRIPTS, getBtcTimeLockScript, getXudtTypeScript } from '../constants';
import { buildBtcTimeCellsSpentTx } from '../rgbpp/btc-time';
import { genBtcTransferCkbVirtualTx } from '../rgbpp/btc-transfer';
import { Collector } from '../collector';
import { TypeAssetNotSupportedError } from '../error';
import { serializeScript } from '@nervosnetwork/ckb-sdk-utils';
import { IndexerCell } from '../types';
import { BtcAssetsApi } from '@rgbpp-sdk/service';

vi.mock('axios');

const STATIC_URL = 'https://typeid-contract-cell-deps.rgbpp.com/compatible-udt.json';
const GITHUB_URL = 'https://raw.githubusercontent.com/RGBPlusPlus/typeid-contract-cell-deps/main/compatible-udt.json';
const CUSTOM_URL = 'https://example.com/compatible-udt.json';

const STATIC_CODE_HASH = '0x1111111111111111111111111111111111111111111111111111111111111111';
const GITHUB_CODE_HASH = '0x2222222222222222222222222222222222222222222222222222222222222222';
const CUSTOM_CODE_HASH = '0x3333333333333333333333333333333333333333333333333333333333333333';

const requestedUrls = () => vi.mocked(axios.get).mock.calls.map(([url]) => url);
const registryRequests = () => requestedUrls().filter((url) => url === STATIC_URL || url === GITHUB_URL);

// CompatibleXUDTRegistry keeps its state in static fields, reset them so the cases stay independent
const resetRegistry = () => {
  CompatibleXUDTRegistry['cache'] = undefined;
  CompatibleXUDTRegistry['xudtUrl'] = STATIC_URL;
  CompatibleXUDTRegistry['pendingRefreshes'].clear();
};

beforeEach(() => {
  vi.mocked(axios.get).mockReset();
  resetRegistry();
});

describe('CompatibleXUDTRegistry.refreshCache', () => {
  it('requests each built-in source once when called without a URL, falling back to GitHub', async () => {
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
      if (url === GITHUB_URL) {
        return { data: [{ codeHash: GITHUB_CODE_HASH }] };
      }
      throw new Error(`unreachable: ${url}`);
    });

    await CompatibleXUDTRegistry.refreshCache();

    expect(requestedUrls()).toHaveLength(2);
    expect(requestedUrls()).toEqual(expect.arrayContaining([STATIC_URL, GITHUB_URL]));
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([{ codeHash: GITHUB_CODE_HASH, hashType: 'type' }]);
  });

  it('requests each built-in source once when called with the built-in GitHub URL', async () => {
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
      if (url === STATIC_URL) {
        return { data: [{ codeHash: STATIC_CODE_HASH }] };
      }
      throw new Error(`unreachable: ${url}`);
    });

    await CompatibleXUDTRegistry.refreshCache(GITHUB_URL);

    expect(requestedUrls()).toHaveLength(2);
    expect(requestedUrls()).toEqual(expect.arrayContaining([STATIC_URL, GITHUB_URL]));
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([{ codeHash: STATIC_CODE_HASH, hashType: 'type' }]);
  });

  it('requests only the custom URL when one is provided', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: [{ codeHash: CUSTOM_CODE_HASH }] });

    await CompatibleXUDTRegistry.refreshCache(CUSTOM_URL);

    expect(requestedUrls()).toEqual([CUSTOM_URL]);
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([{ codeHash: CUSTOM_CODE_HASH, hashType: 'type' }]);
  });

  it('keeps the static list when every source fails', async () => {
    vi.mocked(axios.get).mockRejectedValue(new Error('unreachable'));

    await CompatibleXUDTRegistry.refreshCache();

    expect(requestedUrls()).toHaveLength(2);
    expect(CompatibleXUDTRegistry['cache']).toBeUndefined();
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual(COMPATIBLE_XUDT_TYPE_SCRIPTS);
  });

  it('uses the valid list from GitHub when the other source first returns an HTML page with HTTP 200', async () => {
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
      if (url === STATIC_URL) {
        return { status: 200, data: '<!DOCTYPE html><html><body>Error</body></html>' };
      }
      // Resolve after the HTML page, so the HTML page is the first settled response
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { status: 200, data: [{ codeHash: GITHUB_CODE_HASH }] };
    });

    await CompatibleXUDTRegistry.refreshCache();

    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([{ codeHash: GITHUB_CODE_HASH, hashType: 'type' }]);
  });

  it('keeps the previous list when no source returns a valid list', async () => {
    // Load an initial list successfully
    vi.mocked(axios.get).mockResolvedValue({ data: [{ codeHash: STATIC_CODE_HASH }] });
    await CompatibleXUDTRegistry.refreshCache();
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([{ codeHash: STATIC_CODE_HASH, hashType: 'type' }]);

    // Refresh again, with an HTML page from one source and an invalid codeHash from the other
    vi.mocked(axios.get).mockReset();
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
      if (url === STATIC_URL) {
        return { data: '<html></html>' };
      }
      return { data: [{ codeHash: '0x1234' }] };
    });
    await CompatibleXUDTRegistry.refreshCache();
    expect(requestedUrls()).toHaveLength(2);

    // The previous list is still returned and still fresh, so no new request is sent
    vi.mocked(axios.get).mockClear();
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([{ codeHash: STATIC_CODE_HASH, hashType: 'type' }]);
    expect(requestedUrls()).toHaveLength(0);
  });

  it('discards a default response that arrives after switching to a custom URL', async () => {
    let respondDefault!: () => void;
    const defaultReleased = new Promise<void>((resolve) => (respondDefault = resolve));
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
      if (url === CUSTOM_URL) {
        return { data: [{ codeHash: CUSTOM_CODE_HASH }] };
      }
      await defaultReleased;
      return { data: [{ codeHash: STATIC_CODE_HASH }] };
    });

    const defaultRefresh = CompatibleXUDTRegistry.refreshCache();
    await CompatibleXUDTRegistry.refreshCache(CUSTOM_URL);
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([{ codeHash: CUSTOM_CODE_HASH, hashType: 'type' }]);
    const customCache = CompatibleXUDTRegistry['cache'];
    expect(customCache?.sourceKey).toBe(CUSTOM_URL);

    respondDefault();
    await defaultRefresh;

    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([{ codeHash: CUSTOM_CODE_HASH, hashType: 'type' }]);
    expect(CompatibleXUDTRegistry['cache']).toBe(customCache);
  });

  it('does not reuse the previous source list after switching to a source that fails', async () => {
    const OTHER_URL = 'https://example.org/compatible-udt.json';
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
      if (url === CUSTOM_URL) {
        return { data: [{ codeHash: CUSTOM_CODE_HASH }] };
      }
      throw new Error(`unreachable: ${url}`);
    });

    await CompatibleXUDTRegistry.refreshCache(CUSTOM_URL);
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([{ codeHash: CUSTOM_CODE_HASH, hashType: 'type' }]);

    await CompatibleXUDTRegistry.refreshCache(OTHER_URL);
    vi.mocked(axios.get).mockClear();

    // The list from CUSTOM_URL must not be used for OTHER_URL, fall back to the static list and retry OTHER_URL
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual(COMPATIBLE_XUDT_TYPE_SCRIPTS);
    expect(requestedUrls()).toEqual([OTHER_URL]);
  });

  it('uses a valid empty list until it expires', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: [] });

    await CompatibleXUDTRegistry.refreshCache(CUSTOM_URL);
    vi.mocked(axios.get).mockClear();

    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([]);
    expect(requestedUrls()).toHaveLength(0);

    // Once expired, the empty list is still returned while it is refreshed
    CompatibleXUDTRegistry['cache']!.fetchedAt = 0;
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([]);
    expect(requestedUrls()).toEqual([CUSTOM_URL]);
  });
});

describe('CompatibleXUDTRegistry concurrent refreshes', () => {
  it('shares one in-flight refresh across a batch of checks on a cold cache', async () => {
    let respond!: (value: { data: { codeHash: string }[] }) => void;
    const response = new Promise<{ data: { codeHash: string }[] }>((resolve) => (respond = resolve));
    vi.mocked(axios.get).mockReturnValue(response);

    for (let i = 0; i < 40; i++) {
      CompatibleXUDTRegistry.getCompatibleTokens();
    }
    const refresh = CompatibleXUDTRegistry.refreshCache();
    expect(requestedUrls()).toHaveLength(2);
    expect(requestedUrls()).toEqual(expect.arrayContaining([STATIC_URL, GITHUB_URL]));

    respond({ data: [{ codeHash: STATIC_CODE_HASH }] });
    await refresh;
    expect(CompatibleXUDTRegistry.getCompatibleTokens()).toEqual([{ codeHash: STATIC_CODE_HASH, hashType: 'type' }]);

    // Once the refresh has settled, an explicit refresh sends new requests
    await CompatibleXUDTRegistry.refreshCache();
    expect(requestedUrls()).toHaveLength(4);
  });

  it('requests each built-in source once when buildBtcTimeCellsSpentTx checks 40 xUDT cells online', async () => {
    const isMainnet = false;
    const xudtType = { ...getXudtTypeScript(isMainnet), args: `0x${'01'.repeat(32)}` };
    const toLock: CKBComponents.Script = {
      codeHash: '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8',
      hashType: 'type',
      args: `0x${'02'.repeat(20)}`,
    };
    const btcTimeCells: IndexerCell[] = Array.from({ length: 40 }, (_, i) => ({
      blockNumber: '0x0',
      txIndex: '0x0',
      outPoint: { txHash: `0x${(i + 1).toString(16).padStart(64, '0')}`, index: '0x0' },
      output: {
        capacity: '0x5e9f53e00',
        lock: {
          ...getBtcTimeLockScript(isMainnet),
          args: genBtcTimeLockArgs(toLock, `0x${(i + 1).toString(16).padStart(64, '0')}`, 6),
        },
        type: xudtType,
      },
      outputData: `0x${'00'.repeat(16)}`,
    }));
    const btcAssetsApi = {
      getRgbppSpvProof: vi.fn().mockResolvedValue({
        spv_client: { tx_hash: `0x${'03'.repeat(32)}`, index: '0x0' },
        proof: '0x00',
      }),
    } as unknown as BtcAssetsApi;

    // The cell-deps API and the registry sources stay pending until every output has been checked
    let respond!: () => void;
    const released = new Promise<void>((resolve) => (respond = resolve));
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
      await released;
      if (url === STATIC_URL || url === GITHUB_URL) {
        return { data: [] };
      }
      throw new Error(`unreachable: ${url}`);
    });

    const building = buildBtcTimeCellsSpentTx({ btcTimeCells, btcAssetsApi, isMainnet });
    expect(registryRequests()).toHaveLength(2);
    expect(registryRequests()).toEqual(expect.arrayContaining([STATIC_URL, GITHUB_URL]));

    respond();
    const ckbTx = await building;
    expect(ckbTx.outputs).toHaveLength(40);
    expect(registryRequests()).toHaveLength(2);
  });
});

describe('isOfflineMode', () => {
  const vendorCellDeps = {} as CellDepsObject;
  // RUSD Testnet, a compatible xUDT in the static list
  const compatibleXudtType = { ...COMPATIBLE_XUDT_TYPE_SCRIPTS[1], args: `0x${'00'.repeat(32)}` };

  it('is offline only when vendorCellDeps is provided', () => {
    expect(isOfflineMode(vendorCellDeps)).toBe(true);
    expect(isOfflineMode(undefined)).toBe(false);
  });

  it('checks compatible xUDT without network requests when vendorCellDeps is provided', () => {
    vi.mocked(axios.get).mockResolvedValue({ data: [] });

    expect(isUDTTypeSupported(compatibleXudtType, false, isOfflineMode(vendorCellDeps))).toBe(true);
    expect(requestedUrls()).toHaveLength(0);
  });

  it('refreshes the compatible xUDT registry when vendorCellDeps is not provided', () => {
    vi.mocked(axios.get).mockResolvedValue({ data: [] });

    // A cold cache falls back to the static list while it is refreshed in the background
    expect(isUDTTypeSupported(compatibleXudtType, false, isOfflineMode(undefined))).toBe(true);
    expect(requestedUrls()).toEqual(expect.arrayContaining([STATIC_URL, GITHUB_URL]));
  });
});

describe('CompatibleXUDTRegistry in offline mode', () => {
  const customXudtType: CKBComponents.Script = {
    codeHash: CUSTOM_CODE_HASH,
    hashType: 'type',
    args: `0x${'00'.repeat(32)}`,
  };
  const customXudtDep: CKBComponents.CellDep = {
    outPoint: { txHash: `0x${'44'.repeat(32)}`, index: '0x0' },
    depType: 'code',
  };
  // Providing a cell dep for the custom xUDT approves it
  const approvingVendorCellDeps = {
    compatibleXudt: { [CUSTOM_CODE_HASH]: customXudtDep },
  } as unknown as CellDepsObject;
  const vendorCellDeps = { compatibleXudt: {} } as unknown as CellDepsObject;

  it('supports a custom xUDT listed in vendorCellDeps.compatibleXudt, without network requests', () => {
    vi.mocked(axios.get).mockResolvedValue({ data: [{ codeHash: CUSTOM_CODE_HASH }] });

    const offline = isOfflineMode(approvingVendorCellDeps);
    expect(isUDTTypeSupported(customXudtType, false, offline, approvingVendorCellDeps)).toBe(true);
    expect(CompatibleXUDTRegistry.getCompatibleTokens(offline, approvingVendorCellDeps)).toEqual([
      ...COMPATIBLE_XUDT_TYPE_SCRIPTS,
      { codeHash: CUSTOM_CODE_HASH, hashType: 'type' },
    ]);
    expect(requestedUrls()).toHaveLength(0);
  });

  it('normalizes the code hashes in vendorCellDeps.compatibleXudt to lower case', () => {
    const upperCase = `0x${'AB'.repeat(32)}`;
    const lowerCase = upperCase.toLowerCase();
    // The same xUDT in both cases, and a built-in one in upper case
    const builtInUpperCase = `0x${COMPATIBLE_XUDT_TYPE_SCRIPTS[1].codeHash.slice(2).toUpperCase()}`;
    const deps = {
      compatibleXudt: { [upperCase]: customXudtDep, [lowerCase]: customXudtDep, [builtInUpperCase]: customXudtDep },
    } as unknown as CellDepsObject;

    expect(CompatibleXUDTRegistry.getCompatibleTokens(true, deps)).toEqual([
      ...COMPATIBLE_XUDT_TYPE_SCRIPTS,
      { codeHash: lowerCase, hashType: 'type' },
    ]);
    expect(isUDTTypeSupported({ ...customXudtType, codeHash: lowerCase }, false, true, deps)).toBe(true);
  });

  it('keeps the built-in compatible xUDTs supported offline', () => {
    // RUSD Testnet, a compatible xUDT in the static list
    const rusdType = { ...COMPATIBLE_XUDT_TYPE_SCRIPTS[1], args: `0x${'00'.repeat(32)}` };
    expect(isUDTTypeSupported(rusdType, false, true, approvingVendorCellDeps)).toBe(true);
    expect(isUDTTypeSupported(rusdType, false, true, vendorCellDeps)).toBe(true);
  });

  it('does not use a registry list loaded earlier, so only the caller-approved list decides offline', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: [{ codeHash: CUSTOM_CODE_HASH }] });
    await CompatibleXUDTRegistry.refreshCache(CUSTOM_URL);
    vi.mocked(axios.get).mockClear();

    expect(isUDTTypeSupported(customXudtType, false, isOfflineMode(vendorCellDeps), vendorCellDeps)).toBe(false);
    expect(CompatibleXUDTRegistry.getCompatibleTokens(true, vendorCellDeps)).toEqual(COMPATIBLE_XUDT_TYPE_SCRIPTS);
    expect(requestedUrls()).toHaveLength(0);
  });

  it('ignores vendorCellDeps.compatibleXudt keys that are not code hashes', () => {
    const malformed = { compatibleXudt: { '0x1234': customXudtDep } } as unknown as CellDepsObject;
    expect(CompatibleXUDTRegistry.getCompatibleTokens(true, malformed)).toEqual(COMPATIBLE_XUDT_TYPE_SCRIPTS);
  });

  describe('genBtcTransferCkbVirtualTx', () => {
    // Reaching the collector means the type check passed
    const reachedCollector = new Error('reached collector');
    const build = (deps: CellDepsObject) =>
      genBtcTransferCkbVirtualTx({
        collector: { getCells: vi.fn().mockRejectedValue(reachedCollector) } as unknown as Collector,
        xudtTypeBytes: serializeScript(customXudtType),
        rgbppLockArgsList: [`0x01000000${'00'.repeat(32)}`],
        transferAmount: BigInt(1),
        isMainnet: false,
        vendorCellDeps: deps,
      });

    it('accepts a custom xUDT whose cell dep the caller provides', async () => {
      await expect(build(approvingVendorCellDeps)).rejects.toBe(reachedCollector);
      expect(requestedUrls()).toHaveLength(0);
    });

    it('rejects a custom xUDT the caller does not provide a cell dep for', async () => {
      await expect(build(vendorCellDeps)).rejects.toBeInstanceOf(TypeAssetNotSupportedError);
    });
  });
});

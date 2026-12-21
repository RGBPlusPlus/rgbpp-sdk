import axios from 'axios';
import {
  COMPATIBLE_XUDT_TYPE_SCRIPTS,
  getBtcTimeLockDep,
  getRgbppLockDep,
  getUniqueTypeDep,
  getUtxoAirdropBadgeTypeDep,
  getXudtDep,
} from '../constants';
import { BTCTestnetType } from '../types';
import { encodeOutPointKey, normalizeOutPoint } from './id';

export interface CellDepsObject {
  rgbpp: {
    mainnet: CKBComponents.CellDep;
    testnet: CKBComponents.CellDep;
    signet: CKBComponents.CellDep;
  };
  btcTime: {
    mainnet: CKBComponents.CellDep;
    testnet: CKBComponents.CellDep;
    signet: CKBComponents.CellDep;
  };
  xudt: {
    testnet: CKBComponents.CellDep;
  };
  unique: {
    testnet: CKBComponents.CellDep;
  };
  utxoAirdropBadge: {
    testnet: CKBComponents.CellDep;
    mainnet: CKBComponents.CellDep;
  };
  compatibleXudt: {
    [codeHash: string]: CKBComponents.CellDep;
  };
}
const GITHUB_CELL_DEPS_JSON_URL =
  'https://raw.githubusercontent.com/RGBPlusPlus/typeid-contract-cell-deps/main/deployment/cell-deps.json';

const STATIC_CELL_DEPS_JSON_URL = 'https://typeid-contract-cell-deps.rgbpp.com/deployment/cell-deps.json';

const CELL_DEPS_JSON_URL = 'https://typeid-contract-cell-deps.rgbpp.com/api/cell-deps';

const request = (url: string) => axios.get(url, { timeout: 10000 });

const fetchCellDepsJsonFromStaticSource = async () => {
  try {
    const response = await Promise.any([request(STATIC_CELL_DEPS_JSON_URL), request(GITHUB_CELL_DEPS_JSON_URL)]);
    return response.data as CellDepsObject;
  } catch (error) {
    // for (const e of error.errors) {
    //   console.error('Error fetching cell deps from static source:', e);
    // }
  }
};

export const fetchCellDepsJson = async () => {
  try {
    const response = await request(CELL_DEPS_JSON_URL);
    if (response && response.data) {
      return response.data as CellDepsObject;
    }
    return await fetchCellDepsJsonFromStaticSource();
  } catch (error) {
    // console.error('Error fetching cell deps from vercel server:', error);
    return await fetchCellDepsJsonFromStaticSource();
  }
};

export interface CellDepsSelected {
  rgbpp?: boolean;
  btcTime?: boolean;
  xudt?: boolean;
  unique?: boolean;
  compatibleXudtCodeHashes?: string[];
  utxoAirdropBadge?: boolean;
}

export const fetchTypeIdCellDeps = async (
  isMainnet: boolean,
  selected: CellDepsSelected,
  btcTestnetType?: BTCTestnetType,
  vendorCellDeps?: CellDepsObject,
): Promise<CKBComponents.CellDep[]> => {
  let cellDeps: CKBComponents.CellDep[] = [];

  let rgbppLockDep = getRgbppLockDep(isMainnet, btcTestnetType);
  let btcTimeDep = getBtcTimeLockDep(isMainnet, btcTestnetType);
  let xudtDep = getXudtDep(isMainnet);
  let uniqueDep = getUniqueTypeDep(isMainnet);
  let utxoAirdropBadgeDep = getUtxoAirdropBadgeTypeDep(isMainnet);

  const cellDepsObj = vendorCellDeps ?? (await fetchCellDepsJson());

  if (selected.rgbpp === true) {
    if (cellDepsObj?.rgbpp) {
      const { signet, testnet, mainnet } = cellDepsObj.rgbpp;
      if (btcTestnetType === 'Signet') {
        rgbppLockDep = signet;
      } else {
        rgbppLockDep = isMainnet ? mainnet : testnet;
      }
    }
    // RGB++ config cell is deployed together with the RGB++ lock contract
    //
    // contract_deployment_transaction:
    //   - output(index=0, data=rgbpp_code)
    //   - output(index=1, data=rgbpp_config)
    //
    cellDeps = [
      ...cellDeps,
      rgbppLockDep,
      {
        ...rgbppLockDep,
        outPoint: {
          ...rgbppLockDep.outPoint,
          index: '0x1',
        },
      },
    ] as CKBComponents.CellDep[];
  }

  if (selected.btcTime === true) {
    if (cellDepsObj?.btcTime) {
      const { signet, testnet, mainnet } = cellDepsObj.btcTime;
      if (btcTestnetType === 'Signet') {
        btcTimeDep = signet;
      } else {
        btcTimeDep = isMainnet ? mainnet : testnet;
      }
    }
    // BTC Time config cell is deployed together with the BTC Time lock contract
    //
    // contract_deployment_transaction:
    //   - output(index=0, data=rgbpp_code)
    //   - output(index=1, data=rgbpp_config)
    //
    cellDeps = [
      ...cellDeps,
      btcTimeDep,
      {
        ...btcTimeDep,
        outPoint: {
          ...btcTimeDep.outPoint,
          index: '0x1',
        },
      },
    ] as CKBComponents.CellDep[];
  }

  if (selected.xudt === true) {
    if (!isMainnet && cellDepsObj?.xudt) {
      xudtDep = cellDepsObj.xudt.testnet;
    }
    cellDeps = [...cellDeps, xudtDep] as CKBComponents.CellDep[];
  }

  if (selected.unique === true) {
    if (!isMainnet && cellDepsObj?.unique) {
      uniqueDep = cellDepsObj.unique.testnet;
    }
    cellDeps = [...cellDeps, uniqueDep] as CKBComponents.CellDep[];
  }

  if (selected.utxoAirdropBadge === true) {
    if (cellDepsObj?.utxoAirdropBadge) {
      utxoAirdropBadgeDep = isMainnet ? cellDepsObj.utxoAirdropBadge.mainnet : cellDepsObj.utxoAirdropBadge.testnet;
    }
    cellDeps = [...cellDeps, utxoAirdropBadgeDep] as CKBComponents.CellDep[];
  }

  /**
   * "compatibleXudt": {
    "0x1142755a044bf2ee358cba9f2da187ce928c91cd4dc8692ded0337efa677d21a": {
      "outPoint": {
        "index": "0x0",
        "txHash": "0xed7d65b9ad3d99657e37c4285d585fea8a5fcaf58165d54dacf90243f911548b"
      },
      "depType": "code"
    },
    "0x26a33e0815888a4a0614a0b7d09fa951e0993ff21e55905510104a0b1312032b": {
      "outPoint": {
        "index": "0x0",
        "txHash": "0x8ec1081bd03e5417bb4467e96f4cec841acdd35924538a35e7547fe320118977"
      },
      "depType": "code"
    }
  }
   */
  if (selected.compatibleXudtCodeHashes && selected.compatibleXudtCodeHashes?.length > 0) {
    if (cellDepsObj?.compatibleXudt === undefined) {
      throw new Error('Compatible xUDT cell deps are null');
    }
    // Code hashes are matched case-insensitively
    const cellDepByCodeHash = new Map(
      Object.entries(cellDepsObj.compatibleXudt).map(([codeHash, cellDep]) => [codeHash.toLowerCase(), cellDep]),
    );
    const codeHashes = Array.from(new Set(selected.compatibleXudtCodeHashes.map((codeHash) => codeHash.toLowerCase())));
    const compatibleCellDeps = codeHashes.map((codeHash) => cellDepByCodeHash.get(codeHash));
    if (!compatibleCellDeps.every((cellDep): cellDep is CKBComponents.CellDep => !!cellDep)) {
      throw new Error('The specific compatible xUDT cell deps are not found');
    }
    cellDeps = [...cellDeps, ...compatibleCellDeps];
  }

  return dedupeCellDeps(cellDeps);
};

// CKB rejects a transaction with duplicate cell deps (same out point and dep type),
// and scripts may share one, e.g. the standard xUDT and a compatible xUDT in the same dep group
// The out points are normalized (see normalizeOutPoint()): they go into the transaction as they are
const dedupeCellDeps = (cellDeps: CKBComponents.CellDep[]): CKBComponents.CellDep[] => {
  const normalized = cellDeps.map((cellDep) =>
    cellDep.outPoint ? { ...cellDep, outPoint: normalizeOutPoint(cellDep.outPoint) } : cellDep,
  );
  const keys = normalized.map(
    ({ outPoint, depType }) => `${outPoint ? encodeOutPointKey(outPoint) : outPoint}:${depType}`,
  );
  return normalized.filter((_, i) => keys.indexOf(keys[i]) === i);
};

const STATIC_COMPATIBLE_XUDT_URL = 'https://typeid-contract-cell-deps.rgbpp.com/compatible-udt.json';
const GITHUB_STATIC_COMPATIBLE_XUDT_URL =
  'https://raw.githubusercontent.com/RGBPlusPlus/typeid-contract-cell-deps/main/compatible-udt.json';

/**
 * The `CompatibleXUDTRegistry` class is responsible for managing a cache of compatible XUDT (eXtensible User-Defined Token) scripts.
 * It fetches and caches the compatible tokens from specified URLs and refreshes the cache periodically.
 * In offline mode, the static list plus the xUDTs in `vendorCellDeps.compatibleXudt` is used, without requests.
 */
export class CompatibleXUDTRegistry {
  // The last list successfully loaded, with the source it was loaded from. An empty list is a valid list.
  private static cache?: { sourceKey: string; scripts: CKBComponents.Script[]; fetchedAt: number };
  private static CACHE_DURATION = 3 * 60 * 1000; // 3 minutes ([about 24 CKB blocks](https://docs-old.nervos.org/docs/essays/tx-confirmation))
  private static xudtUrl = STATIC_COMPATIBLE_XUDT_URL;
  // The in-flight refresh for each source, so concurrent callers share one round of requests
  private static pendingRefreshes = new Map<string, Promise<void>>();

  // If you want to get the latest compatible xUDT list, CompatibleXUDTRegistry.refreshCache should be called first
  // Offline: no request, and the xUDTs the caller provides cell deps for in vendorCellDeps.compatibleXudt are also supported.
  static getCompatibleTokens(offline?: boolean, vendorCellDeps?: CellDepsObject): CKBComponents.Script[] {
    if (offline) {
      return withVendorCompatibleXudts(COMPATIBLE_XUDT_TYPE_SCRIPTS, vendorCellDeps);
    }

    // Only reuse a list loaded from the currently selected source
    const cache = this.cache?.sourceKey === this.sourceKeyOf(this.xudtUrl) ? this.cache : undefined;
    if (!cache || Date.now() - cache.fetchedAt > this.CACHE_DURATION) {
      this.refreshCache(this.xudtUrl);
    }
    return cache ? cache.scripts : COMPATIBLE_XUDT_TYPE_SCRIPTS;
  }

  /**
   * Refreshes the cache by fetching the compatible xUDT list.
   *
   * Without a URL (or with one of the built-in URLs), the built-in sources
   * (typeid-contract-cell-deps.rgbpp.com and GitHub) are requested concurrently via `Promise.any`, and the
   * first response that is a valid compatible xUDT list is used. With a custom URL, only that URL is requested.
   * If the fetch is successful, it caches the fetched list (an empty list included) together with
   * its source and the fetch time. `getCompatibleTokens` only reuses a list loaded from the currently
   * selected source, and falls back to the static list until that source has loaded successfully.
   * While a refresh of the same source is in flight, later calls reuse it instead
   * of sending new requests. A response that arrives after another source has been
   * selected is discarded.
   *
   * @param url - An optional custom URL to fetch data from. If not provided,
   * the built-in sources are used.
   * @returns A promise that resolves when the cache has been refreshed.
   */
  static refreshCache(url?: string): Promise<void> {
    this.xudtUrl = url ?? STATIC_COMPATIBLE_XUDT_URL;
    const sourceKey = this.sourceKeyOf(this.xudtUrl);

    const pending = this.pendingRefreshes.get(sourceKey);
    if (pending) {
      return pending;
    }
    const refresh = this.fetchCompatibleTokens(sourceKey).finally(() => {
      this.pendingRefreshes.delete(sourceKey);
    });
    this.pendingRefreshes.set(sourceKey, refresh);
    return refresh;
  }

  // Both built-in URLs request the same pair of sources, so they share one source key
  private static sourceKeyOf(url: string): string {
    const isBuiltIn = url === STATIC_COMPATIBLE_XUDT_URL || url === GITHUB_STATIC_COMPATIBLE_XUDT_URL;
    return isBuiltIn ? STATIC_COMPATIBLE_XUDT_URL : url;
  }

  private static async fetchCompatibleTokens(sourceKey: string): Promise<void> {
    try {
      const scripts = await (sourceKey === STATIC_COMPATIBLE_XUDT_URL
        ? Promise.any([
            requestCompatibleXudtList(STATIC_COMPATIBLE_XUDT_URL),
            requestCompatibleXudtList(GITHUB_STATIC_COMPATIBLE_XUDT_URL),
          ])
        : requestCompatibleXudtList(sourceKey));
      // Discard the response if another source has been selected since this refresh started
      if (this.sourceKeyOf(this.xudtUrl) !== sourceKey) {
        return;
      }
      this.cache = { sourceKey, scripts, fetchedAt: Date.now() };
    } catch (error) {
      // console.error(error)
    }
  }
}

const isHash = (value: unknown): value is string => typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value);

// Appends the code hashes (in lower case) in vendorCellDeps.compatibleXudt that are not in the list yet
const withVendorCompatibleXudts = (
  scripts: CKBComponents.Script[],
  vendorCellDeps?: CellDepsObject,
): CKBComponents.Script[] => {
  const known = new Set(scripts.map((script) => script.codeHash.toLowerCase()));
  const approved = Object.keys(vendorCellDeps?.compatibleXudt ?? {})
    .filter(isHash)
    .map((codeHash) => codeHash.toLowerCase())
    .filter((codeHash, i, codeHashes) => !known.has(codeHash) && codeHashes.indexOf(codeHash) === i)
    .map((codeHash) => ({ codeHash, hashType: 'type' }) as CKBComponents.Script);
  return approved.length > 0 ? [...scripts, ...approved] : scripts;
};

/**
 * Fetches a compatible xUDT list and rejects unless the response is a list of entries with a valid `codeHash`,
 * so `Promise.any` skips an invalid response (e.g. an HTML error page served with HTTP 200) from one source.
 */
const requestCompatibleXudtList = async (url: string): Promise<CKBComponents.Script[]> => {
  const { data } = await request(url);
  if (!Array.isArray(data) || !data.every((xudt) => isHash(xudt?.codeHash))) {
    throw new Error(`Invalid compatible xUDT list from ${url}`);
  }
  return data.map(
    (xudt: { codeHash: string }) =>
      ({ codeHash: xudt.codeHash.toLowerCase(), hashType: 'type' }) as CKBComponents.Script,
  );
};

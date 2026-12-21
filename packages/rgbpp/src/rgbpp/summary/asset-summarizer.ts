import { Cell, Script, blockchain } from '@ckb-lumos/base';
import { bytes } from '@ckb-lumos/codec';
import { Utxo, encodeUtxoId } from '@rgbpp-sdk/btc';
import { leToU128, encodeCellId, isUDTTypeSupported, CellDepsObject } from '@rgbpp-sdk/ckb';

// A UTXO with its cells. Give the UTXO id instead of the UTXO when the UTXO itself is not available,
// e.g. when it is already spent on BTC
export type AssetGroup = { utxo: Utxo; cells: Cell[] } | { utxoId: string; cells: Cell[] };

export interface XudtAssetSummary {
  amount: bigint;
  utxoCount: number;
  cellCount: number;
}

export interface XudtTypeAssetSummary extends XudtAssetSummary {
  type: Script;
}

export interface AssetGroupSummary {
  utxoId: string;
  cellIds: string[];
  xudtCellIds: string[];
  // Record<xudtTypeArgs, AssetSummary>. xUDTs with the same type args but different code hashes are merged,
  // use xudtAssetsByType to tell them apart
  xudtAssets: Record<string, XudtAssetSummary>;
  // Record<serialized xUDT type script (hex), AssetSummary>
  xudtAssetsByType: Record<string, XudtTypeAssetSummary>;
}

export interface TransactionGroupSummary {
  utxoCount: number;
  cellCount: number;
  xudtCellCount: number;
  utxoIds: string[];
  cellIds: string[];
  xudtCellIds: string[];
  // Record<xudtTypeArgs, AssetSummary>. xUDTs with the same type args but different code hashes are merged,
  // use xudtAssetsByType to tell them apart
  xudtAssets: Record<string, XudtAssetSummary>;
  // Record<serialized xUDT type script (hex), AssetSummary>
  xudtAssetsByType: Record<string, XudtTypeAssetSummary>;
}

// The key of an xUDT in xudtAssetsByType: its serialized type script (hex)
export const encodeXudtTypeKey = (type: Script): string => bytes.hexify(blockchain.Script.pack(type));

export class AssetSummarizer {
  groups: AssetGroupSummary[] = [];

  constructor(public isMainnet: boolean) {}

  addGroup(utxo: Utxo, cells: Cell[], offline: boolean = false, vendorCellDeps?: CellDepsObject): AssetGroupSummary {
    return this.addGroupByUtxoId(encodeUtxoId(utxo.txid, utxo.vout), cells, offline, vendorCellDeps);
  }

  addGroupByUtxoId(
    utxoId: string,
    cells: Cell[],
    offline: boolean = false,
    vendorCellDeps?: CellDepsObject,
  ): AssetGroupSummary {
    const cellIds: string[] = [];
    const xudtCellIds: string[] = [];
    const xudtAssets: Record<string, XudtAssetSummary> = {};
    const xudtAssetsByType: Record<string, XudtTypeAssetSummary> = {};
    for (const cell of cells) {
      const cellId = encodeCellId(cell.outPoint!.txHash, cell.outPoint!.index);
      cellIds.push(cellId);

      const isXudt =
        !!cell.cellOutput.type && isUDTTypeSupported(cell.cellOutput.type, this.isMainnet, offline, vendorCellDeps);
      if (isXudt) {
        // If the cell type is a supported xUDT type, record its asset information
        const xudtTypeArgs = cell.cellOutput.type?.args ?? 'empty';
        const amount = leToU128(cell.data.substring(0, 34));
        if (xudtAssets[xudtTypeArgs] === undefined) {
          xudtAssets[xudtTypeArgs] = {
            utxoCount: 1,
            cellCount: 0,
            amount: 0n,
          };
        }

        xudtCellIds.push(cellId);
        xudtAssets[xudtTypeArgs]!.cellCount += 1;
        xudtAssets[xudtTypeArgs]!.amount += amount;

        const type = cell.cellOutput.type!;
        const typeKey = encodeXudtTypeKey(type);
        xudtAssetsByType[typeKey] ??= { type, utxoCount: 1, cellCount: 0, amount: 0n };
        xudtAssetsByType[typeKey]!.cellCount += 1;
        xudtAssetsByType[typeKey]!.amount += amount;
      } else {
        // TODO: if the cell type is empty or is not xUDT, how to handle/record its info?
      }
    }

    const result: AssetGroupSummary = {
      utxoId,
      cellIds,
      xudtCellIds,
      xudtAssets,
      xudtAssetsByType,
    };

    this.groups.push(result);
    return result;
  }

  addGroups(groups: AssetGroup[], offline: boolean = false, vendorCellDeps?: CellDepsObject): TransactionGroupSummary {
    const groupResults = groups.map((group) =>
      'utxoId' in group
        ? this.addGroupByUtxoId(group.utxoId, group.cells, offline, vendorCellDeps)
        : this.addGroup(group.utxo, group.cells, offline, vendorCellDeps),
    );
    return this.summarizeGroups(groupResults);
  }

  /**
   * Summarizes asset information across multiple AssetGroupSummary objects.
   * If no groups are provided, it summarizes the internally stored groups.
   *
   * @param groups - Optional array of AssetGroupSummary objects to summarize.
   * @returns TransactionGroupSummary - A summary of all assets across the specified groups,
   *          including total UTXO and cell counts, UTXO and cell IDs, and aggregated asset information.
   */
  summarizeGroups(groups?: AssetGroupSummary[]): TransactionGroupSummary {
    const targetGroups = groups ?? this.groups;
    const utxoIds = targetGroups.map((summary) => summary.utxoId);
    const cellIds = targetGroups.flatMap((summary) => summary.cellIds);
    const xudtCellIds = targetGroups.flatMap((summary) => summary.xudtCellIds);
    const xudtAssets = targetGroups.reduce(
      (result, summary) => {
        for (const xudtTypeArgs in summary.xudtAssets) {
          if (!result[xudtTypeArgs]) {
            result[xudtTypeArgs] = {
              utxoCount: 0,
              cellCount: 0,
              amount: 0n,
            };
          }

          result[xudtTypeArgs]!.utxoCount += summary.xudtAssets[xudtTypeArgs]!.utxoCount;
          result[xudtTypeArgs]!.cellCount += summary.xudtAssets[xudtTypeArgs]!.cellCount;
          result[xudtTypeArgs]!.amount += summary.xudtAssets[xudtTypeArgs]!.amount;
        }
        return result;
      },
      {} as Record<string, XudtAssetSummary>,
    );
    const xudtAssetsByType = targetGroups.reduce(
      (result, summary) => {
        for (const [typeKey, asset] of Object.entries(summary.xudtAssetsByType)) {
          result[typeKey] ??= { type: asset.type, utxoCount: 0, cellCount: 0, amount: 0n };
          result[typeKey]!.utxoCount += asset.utxoCount;
          result[typeKey]!.cellCount += asset.cellCount;
          result[typeKey]!.amount += asset.amount;
        }
        return result;
      },
      {} as Record<string, XudtTypeAssetSummary>,
    );

    return {
      utxoCount: utxoIds.length,
      cellCount: cellIds.length,
      xudtCellCount: xudtCellIds.length,
      utxoIds,
      cellIds,
      xudtCellIds,
      xudtAssets,
      xudtAssetsByType,
    };
  }
}

// Type checks of the public types. This file is compiled, not run:
//   pnpm run build:packages && pnpm run test:types
// It imports the built package, as a consumer does, and is compiled with exactOptionalPropertyTypes,
// the strictest setting a consumer may use for optional properties. Vitest does not check types.
import type {
  CompleteTransactionGroupSummary,
  RgbppTransferAllTxGroup,
  RgbppTransferAllTxsParams,
  RgbppTransferAllTxsResult,
  TransactionGroupSummary,
} from 'rgbpp';
import { buildRgbppTransferAllTxs, encodeXudtTypeKey } from 'rgbpp';

// Objects in the shapes they had before xudtAssetsByType existed are still valid
export const legacySummary: TransactionGroupSummary = {
  utxoCount: 0,
  cellCount: 0,
  xudtCellCount: 0,
  utxoIds: [],
  cellIds: [],
  xudtCellIds: [],
  xudtAssets: {},
};
export const legacyResult: RgbppTransferAllTxsResult = {
  transactions: [],
  summary: { included: legacySummary, excluded: legacySummary },
};
export const toLegacyGroup = (group: Omit<RgbppTransferAllTxGroup, 'summary'>): RgbppTransferAllTxGroup => ({
  ...group,
  summary: legacySummary,
});

// The optional field accepts an explicit `undefined`
export const summaryWithUndefined: TransactionGroupSummary = { ...legacySummary, xudtAssetsByType: undefined };

// A complete summary always has the field
// @ts-expect-error xudtAssetsByType is missing
export const incompleteSummary: CompleteTransactionGroupSummary = legacySummary;

// What buildRgbppTransferAllTxs() returns has the field, which is read without a check for `undefined`,
// and it is still a RgbppTransferAllTxsResult
export const readResult = async (params: RgbppTransferAllTxsParams) => {
  const result = await buildRgbppTransferAllTxs(params);
  const plainResult: RgbppTransferAllTxsResult = result;

  const typeKey = encodeXudtTypeKey({ codeHash: '0x', hashType: 'type', args: '0x' });
  const included: bigint | undefined = result.summary.included.xudtAssetsByType[typeKey]?.amount;
  const excluded: bigint | undefined = result.summary.excluded.xudtAssetsByType[typeKey]?.amount;
  const ofGroup: bigint | undefined = result.transactions[0]?.summary.xudtAssetsByType[typeKey]?.amount;
  return { plainResult, included, excluded, ofGroup };
};

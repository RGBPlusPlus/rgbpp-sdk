// Type checks of the asset summarizer, which the package does not export. This file is compiled, not run:
//   pnpm run test:types
// It is compiled with exactOptionalPropertyTypes, see public-types.ts.
import type { Cell } from '@ckb-lumos/base';
import type { Utxo } from '@rgbpp-sdk/btc';
import { AssetSummarizer } from '../../src/rgbpp/summary/asset-summarizer';
import type {
  AssetGroup,
  AssetGroupByUtxoId,
  AssetGroupInput,
  AssetGroupSummary,
  CompleteAssetGroupSummary,
} from '../../src/rgbpp/summary/asset-summarizer';

declare const utxo: Utxo;
declare const cells: Cell[];
declare const summarizer: AssetSummarizer;

// AssetGroup is an interface with the UTXO: it can be extended, and its utxo read without narrowing
interface LabeledGroup extends AssetGroup {
  label: string;
}
export const labeledGroup: LabeledGroup = { label: 'a', utxo, cells };
export const txid: string = labeledGroup.utxo.txid;

// addGroups() takes a group in either form, and the field of the other form may be there, also as `undefined`
export const groups: AssetGroupInput[] = [
  labeledGroup,
  { utxo, cells },
  { utxoId: 'txid:0', cells } satisfies AssetGroupByUtxoId,
  { utxo, utxoId: undefined, cells },
  { utxo: undefined, utxoId: 'txid:0', cells },
  { utxo, utxoId: 'txid:0', cells },
];
// @ts-expect-error a group needs a utxo or a utxoId
export const emptyGroup: AssetGroupInput = { cells };

// A group summary in the shape it had before xudtAssetsByType existed is still valid, also with an explicit `undefined`
export const legacyGroupSummary: AssetGroupSummary = { utxoId: 'txid:0', cellIds: [], xudtCellIds: [], xudtAssets: {} };
export const groupSummaryWithUndefined: AssetGroupSummary = { ...legacyGroupSummary, xudtAssetsByType: undefined };
// @ts-expect-error xudtAssetsByType is missing
export const incompleteGroupSummary: CompleteAssetGroupSummary = legacyGroupSummary;

// What the summarizer returns has the field, which is read without a check for `undefined`
export const added: number = Object.keys(summarizer.addGroup(utxo, cells).xudtAssetsByType).length;
export const addedById: number = Object.keys(summarizer.addGroupByUtxoId('txid:0', cells).xudtAssetsByType).length;
export const addedGroups: number = Object.keys(summarizer.addGroups(groups).xudtAssetsByType).length;
export const summarized: number = Object.keys(summarizer.summarizeGroups([legacyGroupSummary]).xudtAssetsByType).length;

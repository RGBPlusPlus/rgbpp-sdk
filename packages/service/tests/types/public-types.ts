// Type checks of the public types. This file is compiled, not run:
//   pnpm run build:packages && pnpm run test:types
// It imports the built package, as a consumer does. Vitest does not check types.
import { BtcAssetsApi } from '@rgbpp-sdk/service';
import type { BtcApis, BtcApiBlockTransactionIds, BtcApiUtxo } from '@rgbpp-sdk/service';

// Code written for 0.7.4 still compiles: a patch version does not change these types.
// The service may leave block_hash and block_time out of a confirmed UTXO, so check them before use.
export const readBlockHash = (utxo: BtcApiUtxo): string => utxo.status.block_hash;
export const readBlockTime = (utxo: BtcApiUtxo): number => utxo.status.block_time;
export const utxo: BtcApiUtxo = {
  txid: '00'.repeat(32),
  vout: 0,
  value: 546,
  status: { confirmed: true, block_height: 1, block_hash: '00'.repeat(32), block_time: 0 },
};

// The block hash is a string. A number is still accepted, as the parameter was typed as a number
export const getTxids = (service: BtcApis) => [
  service.getBtcBlockTransactionIdsByHash('00'.repeat(32)),
  service.getBtcBlockTransactionIdsByHash(0),
];
export class NumberBlockHashApi extends BtcAssetsApi {
  getBtcBlockTransactionIdsByHash(blockHash: number): Promise<BtcApiBlockTransactionIds> {
    return super.getBtcBlockTransactionIdsByHash(blockHash);
  }
}
export class StringBlockHashApi extends BtcAssetsApi {
  getBtcBlockTransactionIdsByHash(blockHash: string): Promise<BtcApiBlockTransactionIds> {
    return super.getBtcBlockTransactionIdsByHash(blockHash);
  }
}

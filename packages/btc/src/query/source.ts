import {
  BtcApiUtxoParams,
  BtcAssetsApi,
  BtcAssetsApiError,
  ErrorCodes as ServiceErrorCodes,
  OfflineBtcAssetsDataSourceError,
  BtcApiRecommendedFeeRates,
} from '@rgbpp-sdk/service';
import { BaseOutput, Output, Utxo } from '../transaction/utxo';
import { NetworkType } from '../preset/types';
import { ErrorCodes, TxBuildError } from '../error';
import { TxAddressOutput } from '../transaction/build';
import { isOpReturnScriptPubkey } from '../transaction/embed';
import { addressToScriptPublicKeyHex, getAddressType } from '../address';
import { encodeUtxoId, normalizeTxid } from '../utils';
import { DataCache } from './cache';

export class DataSource {
  public cache: DataCache;
  public service: BtcAssetsApi;
  public networkType: NetworkType;

  constructor(service: BtcAssetsApi, networkType: NetworkType) {
    this.service = service;
    this.networkType = networkType;
    this.cache = new DataCache();
  }

  // Query a UTXO from the service.
  // Will throw error if the target output is unspendable.
  // When set "confirmed = true", will throw error if the output is unconfirmed.
  async getUtxo(hash: string, index: number, requireConfirmed?: boolean): Promise<Utxo | undefined> {
    const output = await this.getOutput(hash, index, requireConfirmed);
    if (output && !('address' in output)) {
      throw TxBuildError.withComment(ErrorCodes.UNSPENDABLE_OUTPUT, `hash: ${hash}, index: ${index}`);
    }

    return output;
  }

  // Query an output from the service.
  // Both unspent or unspendable output can be queried from the API.
  // When set "confirmed = true", will throw error if the output is unconfirmed.
  async getOutput(hash: string, index: number, requireConfirmed?: boolean): Promise<Output | Utxo | undefined> {
    const txId = normalizeTxid(hash);
    const tx = await this.service.getBtcTransaction(txId);
    if (!tx) {
      return undefined;
    }
    if (requireConfirmed && !tx.status.confirmed) {
      throw TxBuildError.withComment(ErrorCodes.UNCONFIRMED_UTXO, `hash: ${hash}, index: ${index}`);
    }
    const vout = tx.vout[index];
    if (!vout) {
      return undefined;
    }

    const scriptBuffer = Buffer.from(vout.scriptpubkey, 'hex');
    if (isOpReturnScriptPubkey(scriptBuffer)) {
      return {
        txid: txId,
        vout: index,
        value: vout.value,
        scriptPk: vout.scriptpubkey,
      } as Output;
    }

    return {
      txid: txId,
      vout: index,
      value: vout.value,
      scriptPk: vout.scriptpubkey,
      address: vout.scriptpubkey_address,
      addressType: getAddressType(vout.scriptpubkey_address),
    } as Utxo;
  }

  async isTransactionConfirmed(hash: string): Promise<boolean> {
    const tx = await this.service.getBtcTransaction(normalizeTxid(hash));
    return tx.status.confirmed;
  }

  async getUtxos(address: string, params?: BtcApiUtxoParams): Promise<Utxo[]> {
    const utxos = await this.service.getBtcUtxos(address, params);

    const scriptPk = addressToScriptPublicKeyHex(address, this.networkType);
    // The service may return the same UTXO more than once: return it once
    const utxoIds = new Set<string>();
    return utxos
      .sort((a, b) => {
        const aBlockHeight = a.status.block_height;
        const bBlockHeight = b.status.block_height;
        if (aBlockHeight !== bBlockHeight) {
          return aBlockHeight - bBlockHeight;
        }
        return a.vout - b.vout;
      })
      .map((row): Utxo => {
        return {
          address,
          scriptPk,
          // The txid is used as it is from here on (IDs, comparisons, PSBT inputs), so return it in one form
          txid: normalizeTxid(row.txid),
          vout: row.vout,
          value: row.value,
          addressType: getAddressType(address),
        };
      })
      .filter((utxo) => {
        const utxoId = encodeUtxoId(utxo.txid, utxo.vout);
        return utxoIds.has(utxoId) ? false : !!utxoIds.add(utxoId);
      });
  }

  async collectSatoshi(props: {
    address: string;
    targetAmount: number;
    minUtxoSatoshi?: number;
    allowInsufficient?: boolean;
    onlyNonRgbppUtxos?: boolean;
    onlyConfirmedUtxos?: boolean;
    noAssetsApiCache?: boolean;
    internalCacheKey?: string;
    excludeUtxos?: BaseOutput[];
  }): Promise<{
    utxos: Utxo[];
    satoshi: number;
    exceedSatoshi: number;
  }> {
    const allowInsufficient = props.allowInsufficient ?? false;
    // Compare UTXOs by ID, which ignores the case and the 0x prefix of the txid.
    // A collected UTXO is added to the set, so a UTXO that is in the list twice is counted and spent once.
    const skipUtxoIds = new Set((props.excludeUtxos ?? []).map((utxo) => encodeUtxoId(utxo.txid, utxo.vout)));

    const utxos = await this.cache.optionalCacheUtxos({
      key: props.internalCacheKey,
      getter: () =>
        this.getUtxos(props.address, {
          only_non_rgbpp_utxos: props.onlyNonRgbppUtxos,
          only_confirmed: props.onlyConfirmedUtxos,
          min_satoshi: props.minUtxoSatoshi,
          no_cache: props.noAssetsApiCache,
        }),
    });

    const collected = [];
    let collectedAmount = 0;
    for (const utxo of utxos) {
      if (collectedAmount >= props.targetAmount) {
        break;
      }
      const utxoId = encodeUtxoId(utxo.txid, utxo.vout);
      if (skipUtxoIds.has(utxoId)) {
        continue;
      }
      skipUtxoIds.add(utxoId);
      // The list may come from a cache or from a data source with its own getUtxos(), with txids in any form:
      // return them normalized, as they become the inputs of a transaction
      collected.push({ ...utxo, txid: normalizeTxid(utxo.txid) });
      collectedAmount += utxo.value;
    }

    if (!allowInsufficient && collectedAmount < props.targetAmount) {
      throw TxBuildError.withComment(
        ErrorCodes.INSUFFICIENT_UTXO,
        `expected: ${props.targetAmount}, actual: ${collectedAmount}`,
      );
    }

    return {
      utxos: collected,
      satoshi: collectedAmount,
      exceedSatoshi: collectedAmount - props.targetAmount,
    };
  }

  async getPaymasterOutput(): Promise<TxAddressOutput | undefined> {
    try {
      const paymasterInfo = await this.service.getRgbppPaymasterInfo();
      return {
        address: paymasterInfo.btc_address,
        value: paymasterInfo.fee,
      };
    } catch (err) {
      if (err instanceof BtcAssetsApiError && err.code === ServiceErrorCodes.ASSETS_API_RESOURCE_NOT_FOUND) {
        return undefined;
      } else if (
        err instanceof OfflineBtcAssetsDataSourceError &&
        err.code === ServiceErrorCodes.OFFLINE_DATA_SOURCE_METHOD_NOT_AVAILABLE
      ) {
        return undefined;
      }
      throw err;
    }
  }

  async getBtcRecommendedFeeRates(): Promise<BtcApiRecommendedFeeRates> {
    return this.service.getBtcRecommendedFeeRates();
  }
}

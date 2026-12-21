import { describe, expect, it } from 'vitest';
import { BtcApiTransaction, OfflineBtcAssetsDataSource, RgbppApiSpvProof } from '../src';

describe('OfflineBtcAssetsDataSource', () => {
  const txid = 'ab'.repeat(32);
  const forms: [string, string][] = [
    ['lower case', txid],
    ['upper case', txid.toUpperCase()],
    ['the 0x prefix', `0x${txid}`],
    ['upper case and the 0x prefix', `0x${txid.toUpperCase()}`],
    ['upper case and the 0X prefix', `0X${txid.toUpperCase()}`],
  ];
  const proof = { proof: '0x00', spv_client: { tx_hash: '0x01', index: '0x0' } } as RgbppApiSpvProof;

  // The offline data and the queries may write the same txid in different forms
  describe.each(forms)('with offline data that has the txid in %s', (_, dataTxid) => {
    const source = new OfflineBtcAssetsDataSource({
      txs: [{ txid: dataTxid } as BtcApiTransaction],
      utxos: [],
      rgbppSpvProofs: [{ txid: dataTxid, confirmations: 6, proof }],
    });

    it.each(forms)('finds the transaction and the SPV proof by the txid in %s', async (_, queryTxid) => {
      expect(await source.getBtcTransaction(queryTxid)).toHaveProperty('txid', dataTxid);
      expect(await source.getRgbppSpvProof(queryTxid, 6)).toEqual(proof);
    });
  });

  it('does not find a transaction or an SPV proof it was not given', async () => {
    const source = new OfflineBtcAssetsDataSource({ txs: [], utxos: [], rgbppSpvProofs: [] });
    expect(await source.getBtcTransaction(txid)).toBeUndefined();
    expect(() => source.getRgbppSpvProof(txid, 6)).toThrowError();
  });
});

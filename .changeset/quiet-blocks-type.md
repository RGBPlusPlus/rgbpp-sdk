---
'@rgbpp-sdk/service': patch
---

fix: The `blockHash` parameter of `getBtcBlockTransactionIdsByHash()` is typed as `string` instead of `number`

fix: `block_hash` and `block_time` in `BtcApiUtxo.status` are optional, as the service may return only `block_height` for a confirmed UTXO

fix: `OfflineBtcAssetsDataSource` finds a transaction or an SPV proof whatever the case and the `0x` prefix of the txid, in the offline data and in the query

---
'@rgbpp-sdk/service': patch
---

fix: The `blockHash` parameter of `getBtcBlockTransactionIdsByHash()` accepts a `string`, which a block hash is. A `number` is still accepted, as the parameter was typed as one, so existing code compiles as before

docs: `block_hash` and `block_time` in `BtcApiUtxo.status` may be missing, as the service may return only `block_height` for a confirmed UTXO. They stay required in the type for compatibility, so check them before use

fix: `OfflineBtcAssetsDataSource` finds a transaction or an SPV proof whatever the case and the `0x` prefix of the txid, in the offline data and in the query

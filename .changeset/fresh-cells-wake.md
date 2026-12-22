---
'@rgbpp-sdk/btc': patch
'@rgbpp-sdk/ckb': patch
'rgbpp': patch
---

fix: Update the built-in fallback RGB++ and BTC time lock cell deps (mainnet and testnet) to the live deployments

fix: `CompatibleXUDTRegistry.refreshCache()` without a URL now requests both built-in sources (typeid-contract-cell-deps.rgbpp.com and GitHub) concurrently instead of only the first one, and concurrent refreshes of the same source share one in-flight request. Each response is validated before it can be used, so an invalid response (e.g. an HTML page with HTTP 200) from one source no longer hides a valid list from the other, and a response from a source that is no longer selected is discarded. The cache now records its source, so a list loaded from a previous source is never used for the currently selected one, and a valid empty list is kept until it expires

fix: `buildRgbppTransferAllTxs()` now passes `ckb.vendorCellDeps` through when building the CKB virtual transactions, and summarizes excluded assets with the same offline mode

fix: `isOfflineMode()` now returns `true` only when `vendorCellDeps` is provided, as documented, so offline mode no longer requests the compatible xUDT registry. Offline, the xUDTs in `vendorCellDeps.compatibleXudt` are supported besides the built-in list, so custom xUDTs keep working; the support checks take an optional `vendorCellDeps` argument for this

fix: The BTC transfer and BTC-to-CKB leap builders now add the cell deps of the non-target xUDT cells they preserve, and `fetchTypeIdCellDeps()` throws when a compatible xUDT has no cell dep instead of adding an empty one. `fetchTypeIdCellDeps()` also removes duplicates from the returned cell deps, e.g. when the standard xUDT and a compatible xUDT share a dep group

fix: `buildRgbppTransferAllTxs()` now sums the amount to transfer by the full target type script, so another supported xUDT with the same type args is preserved instead of failing the transfer. The asset summaries have a new `xudtAssetsByType` field, keyed by the serialized type script (see `encodeXudtTypeKey()`), which keeps such xUDTs apart. The field is optional in `TransactionGroupSummary`, so a summary made before it existed is still valid, and `buildRgbppTransferAllTxs()` returns `CompleteTransactionGroupSummary`, which always has it; `xudtAssets` is unchanged and still merges them by type args. `AssetSummarizer.summarizeGroups()` still accepts a group summary without `xudtAssetsByType` (made before the field existed), which is counted in `xudtAssets` only

fix: `genBtcJumpCkbVirtualTx()` binds the non-target RGB++ cells it preserves to their own BTC outputs. The BTC time lock output was counted as a BTC output, so they were bound one output too far: to the BTC change output, or to the paymaster output when a paymaster cell is needed

fix: The code hashes of compatible xUDTs are matched case-insensitively: the keys of `vendorCellDeps.compatibleXudt` and the code hashes of the compatible xUDT lists are normalized to lower case

fix: `genBtcBatchTransferCkbVirtualTx()` throws `RgbppUtxoBindMultiTypeAssetsError` when a BTC UTXO is also bound to any cell other than the target xUDT (another asset, or a cell without a type script). Such cells were left out of the CKB transaction while the BTC transaction spent the UTXO, which would leave them bound to a spent UTXO. It also deduplicates `rgbppLockArgsList`, so lock args passed twice no longer add the same cells twice

fix: `genBtcTransferCkbVirtualTx()` and `genBtcJumpCkbVirtualTx()` count the non-target RGB++ cells in the inputs limit, also with `noMergeOutputCells`

fix: `genBtcTransferCkbVirtualTx()` and `genBtcJumpCkbVirtualTx()` throw `RgbppUtxoBindMultiTypeAssetsError` instead of `Script is required` when a BTC UTXO is bound to xUDT cells and cells without a type script

fix: `isScriptEqual()` ignores the case of hex strings, so `xudtTypeBytes` in upper-case hex matches the cells

docs: An `OfflineCollector` must be given all the live cells of each RGB++ lock, not only the cells of the target type; the offline examples now load them with `{ lock, isDataMustBeEmpty: false }`

fix: The BTC transfer, batch transfer and BTC-to-CKB leap builders no longer add the same cell twice: `deduplicateList()` ignores the case and the `0x` prefix of the lock args (and returns them in lower case with the prefix), the collected cells are deduplicated by out point (`deduplicateCells()`), and `OfflineCollector` deduplicates the cells it is given

fix: `buildRgbppTransferAllTxs()` excludes a UTXO that is also bound to a cell without a type script, instead of failing the whole transfer

fix: Out points are compared by a normalized key (`encodeOutPointKey()`: the tx hash in lower case, the index without leading zeros). `encodeCellId()` returns this key, so the cell ids in the transfer-all summaries are normalized; `OfflineCollector.getLiveCell()` finds a cell by any equivalent form of its out point; and `buildRgbppTransferAllTxs()` deduplicates the cells the service returns before counting them, so a cell returned twice is no longer counted twice

fix: `isRgbppLockCell()`, `isBtcTimeLockCell()` and `isRgbppLockOrBtcTimeLock()` ignore the case of the lock code hash, as `isScriptEqual()` does. A cell with an upper-case code hash was accepted by the CKB builders but not recognized as an RGB++ cell when building the BTC transaction, which then left out the BTC UTXO of that cell

fix: `buildRgbppTransferAllTxs()` no longer fails when an excluded UTXO is not found on BTC anymore (e.g. already spent while the assets API still returns its cells); `AssetSummarizer.addGroups()` also accepts a group by UTXO id (`AssetGroupByUtxoId`; `AssetGroup` is unchanged), and `addGroupByUtxoId()` is added

fix: The BTC transfer, batch transfer and BTC-to-CKB leap builders group the witnesses by the lock args ignoring their case, so the cells of one BTC UTXO get one witness placeholder

fix: `encodeUtxoId()` returns the txid in lower case, so a BTC data source that returns upper-case txids no longer makes `buildRgbppTransferAllTxs()` exclude valid UTXOs (or return no transaction at all); `excludeUtxos` of `DataSource.collectSatoshi()` ignores the case and the `0x` prefix of the txid

fix: `buildRgbppTransferAllTxs()` excludes a UTXO that no longer holds the target xUDT (the cells of the address may be old data), instead of failing the whole transfer

fix: `DataSource.getUtxos()` and `DataSource.getOutput()` return the txid in lower case without the `0x` prefix, whatever form the service returns it in: a prefixed txid made the PSBT build fail

fix: `remove0x()` (in `@rgbpp-sdk/btc` and `@rgbpp-sdk/ckb`) also removes a `0X` prefix, and `append0x()` replaces a `0X` prefix instead of adding a second one, so a txid, tx hash or lock args with the prefix in upper case is handled like the others

fix: The out points that go into a transaction are normalized (`normalizeOutPoint()`: the tx hash in lower case with the `0x` prefix, the index without leading zeros). `deduplicateCells()` and `OfflineCollector` return cells with normalized out points, `fetchTypeIdCellDeps()` returns cell deps with normalized out points, and `encodeCellId()` accepts the `0X` prefix: a cell given with a `0X` prefix no longer makes the builders or `buildRgbppTransferAllTxs()` fail

fix: Out points and BTC txids are validated before they are normalized, so only the case, the prefix and the leading zeros of an index are normalized: `normalizeOutPoint()`, `encodeOutPointKey()`, `encodeCellId()` and `deduplicateCells()` throw `InvalidCellIdError` for any other input (a repeated prefix, whitespace, a wrong length, characters that are not hex, an index over 32 bits), and `encodeUtxoId()`, `DataSource.getUtxos()` and `DataSource.getOutput()` throw `INVALID_UTXO_ID` for such a txid (`normalizeTxid()` is added)

fix: `DataSource.getUtxos()` returns a UTXO once when the service returns it more than once, and `DataSource.collectSatoshi()` counts a UTXO once when the list has it twice: the amount was counted twice, and building the transaction failed with `DUPLICATED_UTXO`

fix: The inputs of a BTC transaction have normalized txids, whatever form the UTXOs are given in (by the caller, by a cache or by a data source with its own `getUtxos()`): `DataSource.collectSatoshi()` returns UTXOs with normalized txids, `TxBuilder.addInput()` normalizes the txid (and throws `INVALID_UTXO_ID` for an invalid one), and `TxBuilder.hasInput()` finds an input by any form of its txid, so the same UTXO given in two forms is rejected as `DUPLICATED_UTXO`

fix: `DataSource.isTransactionConfirmed()` asks the service for the normalized txid, and throws `INVALID_UTXO_ID` for an invalid one without asking the service

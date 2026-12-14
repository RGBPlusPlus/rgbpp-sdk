---
'@rgbpp-sdk/ckb': patch
'rgbpp': patch
---

fix: Update the built-in fallback RGB++ and BTC time lock cell deps (mainnet and testnet) to the live deployments

fix: `CompatibleXUDTRegistry.refreshCache()` without a URL now requests both built-in sources (typeid-contract-cell-deps.rgbpp.com and GitHub) concurrently instead of only the first one, and concurrent refreshes of the same source share one in-flight request. Each response is validated before it can be used, so an invalid response (e.g. an HTML page with HTTP 200) from one source no longer hides a valid list from the other, and a response from a source that is no longer selected is discarded. The cache now records its source, so a list loaded from a previous source is never used for the currently selected one, and a valid empty list is kept until it expires

fix: `buildRgbppTransferAllTxs()` now passes `ckb.vendorCellDeps` through when building the CKB virtual transactions, and summarizes excluded assets with the same offline mode

fix: `isOfflineMode()` now returns `true` only when `vendorCellDeps` is provided, as documented, so offline mode no longer requests the compatible xUDT registry. Offline, the xUDTs in `vendorCellDeps.compatibleXudt` are supported besides the built-in list, so custom xUDTs keep working; the support checks take an optional `vendorCellDeps` argument for this

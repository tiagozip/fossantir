# Fusion dataset exports

`/ai-fde/api/exporting` and `/fusion/api/exporting` publish or refresh a dataset snapshot from a Fusion sheet or region. Publish accepts the client's `documentRid`, `sheetId` or `regionId`, `exportDatasetName`, `parentRid` and `branch`. Update accepts `exportDatasetRid` and `exportDatasetBranch`. Sheets support `firstRowIsHeader`; regions use their named columns. The snapshot uses the existing catalog, transaction, file and schema stores, with CSV data and string columns.

No matching response was captured. The local response includes the dataset, branch and committed transaction. `stale-dataset-exports` takes document RIDs and returns export records whose source data or target transaction has changed. This is a synchronous snapshot, not a scheduled sync; column type overrides and workbook export-link metadata are not implemented.

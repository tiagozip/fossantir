# foundry file conversion

the prefix is /foundry-file-conversion/api. ExcelV2Service exposes three POST routes under /excel/v2/import: options, existing/datasets/{datasetRid}, and new. the body is a binary workbook. query arguments are branchId, fileName, selectedSheet for an existing dataset, and parentRid, selectedSheets, isAppendTransaction, marking for new datasets.

options returns sheetNames. new imports return createdDatasets with rid and name, the fields read by the upload flow. existing imports return 204. the converter uses `xlsx` (SheetJS) so it parses directly in JS. xlsx, xlsm, and legacy binary xls workbooks become CSV files in the shared store with datasets, branches, committed transactions and string schemas. formula cells use workbook cached values. marking arguments on new dataset imports are recorded on the Compass resource and returned by decorated resource reads.

missing resources return Conjure 404 errors, and invalid files or sheet selections return 400. state lasts until server restart. conversion processes the complete workbook in memory. the shared store retains prior transaction files. append transactions write to unique CSV file names so they effectively append without overwriting the historical rows in the dataset view.

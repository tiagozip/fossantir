# foundry-catalog

prefix `/foundry-catalog/api`. the Conjure service name in the frontend bundle is `CatalogService`, and the service paths sit under `/catalog`. the client calls paths such as `/foundry-catalog/api/catalog/datasets/{rid}`.

## contract source

The endpoint list below comes from the generated CatalogService client in `bundles/frontend/bde74d92c592645ccfb352109bff62d59d2660665476e98c7f1bc15a63eb916d.js`. the bundle contains the method names, HTTP methods, path templates, path arguments and query arguments as string literals. examples from that client:

- `createDataset` is `POST /catalog/datasets` with the request body as data.
- `createDataset2` is `POST /catalog/createDataset2` with the request body as data.
- `createBranch2` is `POST /catalog/datasets/{datasetRid}/branchesUnrestricted2/{branchId}` with the request body as data.
- `updateBranch2` is `POST /catalog/datasets/{datasetRid}/branchesUpdate2/{branchId}` with the request body as data.
- `deleteBranch` is `DELETE /catalog/datasets/{datasetRid}/branches/{branchId}`.
- `startTransaction` is `POST /catalog/datasets/{datasetRid}/transactions` with the request body as data.
- `setTransactionType` is `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}` with the request body as data.
- `commitTransaction` is `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/commit` with the request body as data.
- `abortTransaction` is `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/abortWithMetadata` with the request body as data.
- `openFile` is `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/open/{logicalPath}`.
- `closeFile` is `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/close/{logicalPath}` with the request body as data.
- `registerFiles` is `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/register` with the request body as data.
- `removeFile`, `renameFiles2`, `pathReplace2`, `completeDeletion`, `deleteTransactionDataVoid`, batch branch creates and batch branch deletes are present in the same generated client.

`server/services/foundry-catalog.test.ts` covers the local shapes for dataset creation, branch creation, transaction start, file open, file close, commit, unknown dataset 404s and missing latest transaction entries.

## endpoints covered

### datasets and branches

- `GET /catalog/datasets/{datasetRid}` returns `{ rid, fileSystemId }` for a known dataset.
- `GET /catalog/datasets?datasetRid=...` returns a map of `rid -> { rid, fileSystemId }`, filtered to known datasets.
- `POST /catalog/datasets`, `/catalog/createDataset2` and `/catalog/createDatasetWithParent` create a dataset resource and a `master` branch. the handler accepts `datasetRid` or `rid`, `name`, `displayName` or `datasetName`, and `parentFolderRid`, `parentRid` or `parent`.
- `DELETE /catalog/datasets` removes the dataset resource, its branches, its transactions and its files. it accepts `datasetRid`, `rid` or a string body.
- `POST /catalog/batch/datasets2` returns `{ entries: [{ key, value }] }` for known datasets and skips unknown keys.
- `GET /catalog/datasets/{datasetRid}/branches` returns branch id strings, for example `["master"]`.
- `GET /catalog/datasets/{datasetRid}/branches2/{branchId}` returns `{ id, branchId, rid, datasetRid, ancestorBranchIds, creationTransactionRid, transactionRid }`.
- `POST /catalog/datasets/{datasetRid}/branchesUnrestricted2/{branchId}` creates a branch. the handler accepts `parentBranchId`, `parentBranch` or `parent`, and defaults to `master`.
- `POST /catalog/datasets/{datasetRid}/branchesUpdate2/{branchId}` returns the existing branch view after validating the branch.
- `DELETE /catalog/datasets/{datasetRid}/branches/{branchId}` removes that branch and returns 204.
- `POST /catalog/datasets/branches` returns `{ entries: [{ key, value }] }`, where `value` is the branch view list for a known dataset.
- `POST /catalog/batch/branches/branchesCreate2` creates every valid branch key and returns `{ entries: [{ key, value: true }] }`.
- `DELETE /catalog/batch/branches` removes every valid branch key and returns `{ entries: [{ key, value: true }] }` for branches that existed.
- `POST /catalog/datasets/branchesUpdate2` acknowledges batch branch updates with `{ entries: [{ key, value: true }] }`.

### transactions and views

- `GET /catalog/datasets/{datasetRid}/transactions/{ref}` resolves `ref` as a transaction rid, else as a branch id for the latest committed transaction on that branch.
- `POST /catalog/datasets/{datasetRid}/transactions` starts an open transaction. the handler accepts `branchId` or `branch`, defaults to `master`, and accepts `transactionType` or `type` with `APPEND`, `SNAPSHOT`, `UPDATE` or `DELETE`.
- `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}` updates the transaction type.
- `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/provenance` returns 204.
- `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/commit` marks the transaction committed, sets `closeTime`, notifies commit listeners and persists the store.
- `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/abortWithMetadata` marks the transaction aborted and sets `closeTime`.
- `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/unmark` marks the transaction committed again.
- `DELETE /catalog/datasets/{datasetRid}/transactions/{transactionRid}/void` and `POST /completeDeletion` return 204.
- `POST /catalog/batch/transactions2` returns resolved transaction entries and skips missing refs.
- `GET /catalog/datasets/{datasetRid}/reverse-transactions2/{startRef}` and `/reverse-transactions-in-view/{viewTransactionRid}/from/{newestTransactionRid}` return transactions newest first.
- `GET /catalog/datasets/{datasetRid}/views2/{endRef}/files`, `/views/{endRef}/filesTempCreds`, `/views/{endRef}/range`, `/views/{endRef}/stats`, `/views/{endRef}/file2/{logicalPath}` and `/views/{endRef}/fileTempCreds/{logicalPath}` read the committed view.

### files

- `GET /catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/paged2` and `/files/pagedTempCreds` return `{ values: FileMetadata[], nextPageToken }` for files in a transaction.
- `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/open/{logicalPath}` and `/openTempCreds/{logicalPath}` return `{ logicalPath, path, transactionRid }` after validating the dataset and transaction.
- `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/close/{logicalPath}` writes or replaces a store file. the handler reads optional `content`, `sizeBytes`, `size` or `length` from the body.
- `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/register` writes every file in the body array or in `body.files`, then returns both `files` and `values` arrays with file metadata.
- `POST /catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/addToDeleteTransaction`, `/rename2`, `/pathReplace2` and `/remove` return 204 after validating the dataset and transaction.

### supporting endpoints

- `GET /catalog/fileSystems` returns `[{ rid, type, mountPath }]`.
- `GET /registry/default-branch-name-json` returns `"master"` so the client can resolve the default branch.

## response shapes

transaction:

```json
{
  "rid": "ri.foundry.main.transaction...",
  "datasetRid": "ri.foundry.main.dataset...",
  "branchId": "master",
  "type": "SNAPSHOT",
  "transactionType": "SNAPSHOT",
  "status": "COMMITTED",
  "startTime": "2026-01-01T00:00:00.000Z",
  "closeTime": "2026-01-01T00:00:00.000Z",
  "attribution": { "userId": "...", "time": "2026-01-01T00:00:00.000Z" },
  "isDataDeleted": false
}
```

`type` and `transactionType` both use the enum names in `server/lib/store.ts` and the generated client. `status` is `OPEN`, `COMMITTED` or `ABORTED`.

latest transaction batch value:

```json
{
  "rid": "ri.foundry.main.transaction...",
  "transaction": { "rid": "ri.foundry.main.transaction..." },
  "securedTransaction": { "rid": "ri.foundry.main.transaction...", "transaction": { "rid": "ri.foundry.main.transaction..." } }
}
```

The ontology loader reads `value.rid`. Monocle code in `bundles/frontend/982a3f82ad7b4c9a642bba2a8b1511eae31c9e293997e9ca61c45d8f5303c049.js` reads `value.transaction.record.jobRid`, so the local value keeps a `transaction` object even when no job record exists. Missing latest transactions are skipped, not returned as null entries.

file metadata:

```json
{
  "logicalPath": "folder/data.csv",
  "path": "folder/data.csv",
  "pathType": "FILE",
  "transactionRid": "ri.foundry.main.transaction...",
  "fileImportType": null,
  "timeModified": "2026-01-01T00:00:00.000Z",
  "sizeBytes": 14,
  "size": 14,
  "fileMetadata": { "length": 14, "lastModified": "2026-01-01T00:00:00.000Z" }
}
```

## errors

Unknown dataset routes under `/catalog/datasets/{datasetRid}` return a Conjure-style 404:

```json
{
  "errorCode": "NOT_FOUND",
  "errorName": "Catalog:DatasetNotFound",
  "errorInstanceId": "...",
  "parameters": { "datasetRid": "ri.foundry.main.dataset.missing" }
}
```

Unknown branch and transaction mutations return `Catalog:BranchNotFound` and `Default:NotFound` with the same Conjure error envelope.

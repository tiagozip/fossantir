# foundry-catalog

`/foundry-catalog/api` implements `CatalogService` and `InternalCatalogService` in `server/services/foundry-catalog.ts`, backed by the shared PostgreSQL tables (`resources`, `branches`, `transactions`, `files`, `kv`, and `catalog_events`). `server/test/catalog-service.test.ts` exercises the 31 listed CatalogService operations with write/read, view diff, credential download, event offset, and persisted filesystem assertions. The client sends `createDataset2` as `{ type: "requestWithName", requestWithName: { name, parentRid, markings } }`; creation unwraps that union and generates a distinct RID even if another dataset has the same name. Dataset listing returns the visible dataset RIDs and each one's persisted backing filesystem.

## CatalogService

| method | path | notes |
| --- | --- | --- |
| GET | `/catalog/events` | Paged transaction event stream from `catalog_events`, filtered by repeated or comma-separated `types`, `pageToken`, and `limit` |
| GET | `/catalog/events/offset` | Latest event offset from `catalog_events` |
| POST | `/catalog/updateDatasetBackingFileSystem` | Persists the dataset's backing `fileSystemId` in `kv` (`catalog-backing-filesystems`) |
| GET | `/catalog/fileSystems` | Lists the default filesystem plus any external backing filesystems assigned to datasets |
| POST | `/catalog/datasets`, `/catalog/createDataset2`, `/catalog/createDatasetWithParent` | Creates a dataset resource and its default `master` branch |
| GET | `/catalog/datasets`, `/catalog/datasets/{datasetRid}` | Reads dataset views with their current `fileSystemId` |
| POST | `/catalog/batch/datasets2` | Batch lookup returning `{ entries: [{ key, value }] }` |
| DELETE | `/catalog/datasets` | Deletes a dataset and its branches, transactions, and files |
| GET | `/catalog/datasets/{datasetRid}/branches`, `/branches2/{branchId}` | Lists branch IDs or returns a single `BranchView` |
| POST | `/catalog/datasets/branches` | Batch branch listing per dataset |
| POST | `/catalog/datasets/{datasetRid}/branchesUnrestricted2/{branchId}`, `/catalog/batch/branches/branchesCreate2` | Creates single or batch dataset branches |
| POST | `/catalog/datasets/{datasetRid}/branchesUpdate2/{branchId}`, `/catalog/datasets/branchesUpdate2` | Updates parent branch lineage or rolls a branch back to an earlier committed transaction |
| DELETE | `/catalog/datasets/{datasetRid}/branches/{branchId}`, `/catalog/batch/branches` | Deletes single or batch branches |
| POST | `/catalog/datasets/{datasetRid}/transactions` | Opens a transaction and appends a `TRANSACTION_STARTED` event |
| GET | `/catalog/datasets/{datasetRid}/transactions/{ref}` | Resolves a transaction by RID or branch head, including `isDataDeleted` state |
| POST | `/catalog/datasets/{datasetRid}/transactions/{transactionRid}` | Sets the transaction type (`SNAPSHOT`, `APPEND`, `UPDATE`, `DELETE`) |
| POST | `/catalog/datasets/{datasetRid}/transactions/{transactionRid}/commit` | Commits the transaction, appends `TRANSACTION_COMMITTED`, and notifies commit listeners |
| POST | `/catalog/datasets/{datasetRid}/transactions/{transactionRid}/abortWithMetadata` | Aborts the transaction and records abort metadata in `kv` |
| POST | `/catalog/datasets/{datasetRid}/transactions/{transactionRid}/provenance` | Persists transaction provenance metadata in `kv` |
| POST | `/catalog/datasets/{datasetRid}/transactions/{transactionRid}/completeDeletion` | Commits a `DELETE` transaction so its file paths are removed from subsequent views |
| DELETE | `/catalog/datasets/{datasetRid}/transactions/{transactionRid}/void` | Voids transaction file data and marks `isDataDeleted: true` |
| POST | `/catalog/datasets/{datasetRid}/transactions/{transactionRid}/unmark` | Clears the deleted-data mark on a transaction |
| GET | `/catalog/datasets/{datasetRid}/reverse-transactions2/{startRef}`, `/reverse-transactions-in-view/{viewTransactionRid}/from/{newestTransactionRid}` | Reverse-chronological transaction history across a branch or active view |
| GET | `/catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/paged2`, `/pagedTempCreds` | Paged files in a transaction, synthesizing driver logs when absent |
| POST | `/catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/open/{logicalPath}`, `/openTempCreds/{logicalPath}`, `/close/{logicalPath}`, `/register`, `/addToDeleteTransaction`, `/rename2`, `/pathReplace2`, `/remove` | Opens, uploads, registers, renames, prefix-replaces, or deletes files within a transaction |
| GET | `/catalog/datasets/{datasetRid}/views/{endRef}/stats`, `/file2/{logicalPath}`, `/fileTempCreds/{logicalPath}`, `/views/{endTransactionRid}/diff/{previousEndTransactionRid}`, `/read-files-permission` | Computes view file statistics, diffs between views, raw-file read permission checks, and single-file lookups |
| POST | `/catalog/datasets/{datasetRid}/views/{endRef}/fileTempCreds/batch`, `/views2/{endRef}/credentials/{logicalPath}` | Checks dataset access and raw-read policy, returning file metadata and `/foundry-data-proxy/api` download URIs |
| GET | `/catalog/datasets/{datasetRid}/views2/{endRef}/files`, `/filesTempCreds`, `/range` | Lists visible files in a dataset view and returns the view's start/end transaction range |

## InternalCatalogService

| method | path | notes |
| --- | --- | --- |
| POST | `/catalog/batch/branches2` | Batch lookup of `{ datasetRid, branchId }` to `BranchView` |
| POST | `/catalog/batch/view-start-transactions2` | Batch lookup of the first transaction in each dataset view (since the latest `SNAPSHOT`) |
| POST | `/catalog/batch/transactions2`, `/catalog/batch/latest-transactions2` | Batch transaction resolution by RID or branch |
| GET | `/catalog/batch/getDatasetsWithUnexpectedFileSystems` | Lists datasets whose backing filesystem differs from the default filesystem |

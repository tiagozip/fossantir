# internal-catalog

`InternalCatalogService` shares `/foundry-catalog/api` and the persisted dataset, branch, transaction, and filesystem stores with `CatalogService`; implementation is in `server/services/foundry-catalog.ts`. The operation extractor explicitly resolves this service to `foundryCatalogApi`, matching the bundled client's `fetchClientOrUndefined` call. Batch calls take arrays of keys and return `{entries: [{key, value}]}`, omitting unknown keys.

- `POST /catalog/batch/branches2`: returns the branch matching each `{datasetRid, branchId}`.
- `POST /catalog/batch/view-start-transactions2`: resolves `{datasetRid, ref}` and returns the first committed transaction since the latest snapshot in that view. A transaction RID pins the lookup to that historical view even if its branch has since committed a replacement snapshot.
- `POST /catalog/batch/transactions2`: resolves a transaction from `{datasetRid, ref}` or `{datasetRid, transactionRid}`.
- `GET /catalog/batch/getDatasetsWithUnexpectedFileSystems`: reads persisted filesystem assignments, returning non-default entries as `{datasetRid, fileSystemId}` with a `nextPageToken`. `startDatasetRid` is exclusive.

The r17 traced verification confirms successful state evidence for all three assigned operations. Additional tests check that empty views and uncommitted transactions have no committed start, and that mixed-dataset branch and view batches preserve key order while resolving each dataset's own transaction.

`server/test/internal-catalog.test.ts` commits a snapshot and an append transaction, then checks all four operations against the created state. Additional regression coverage verifies mixed found/missing branch keys, missing view references, and exclusive filesystem pagination across two distinct persisted assignments. The three assigned operations have successful traces showing the shared catalog stores for branch/view lookups and Postgres reads for filesystem reporting. The r16 isolated-database tracer pass reconfirmed all three assigned operations. A filesystem regression also restores a dataset to the default filesystem and verifies it disappears from the unexpected-filesystem report without hiding another custom assignment. The request and response shapes are inferred from the bundle method signatures because `server/captured/` has no catalog bodies.

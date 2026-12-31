# objects-data-funnel indexing

`server/services/objects-data-funnel.ts` tracks an indexing state per object type. the state machine is `NOT_STARTED`, `INDEXING`, `ACTIVE`, `FAILED`. statuses persist in the `objects-data-funnel/index-statuses` kv entry and a primary key to row hash map per type persists in `objects-data-funnel/hashes:<object type rid>`.

## triggers

- a committed transaction on a backing dataset, through `onTransactionCommit`.
- `buildHooks` from `pipeline-executor.ts`, for builds on `master`. the indexer skips a type whose last committed transaction is already indexed, so the commit trigger and the build hook do not index twice.
- `POST /objects-data-funnel/api/indexing/reindex` re-reads everything and diffs against the current index. `POST /indexing/replay` drops the index and status first and rebuilds from scratch. both take an optional `{objectTypes: [{rid}]}` and default to every tracked type.

## modes

the indexer reads the `master` chain from the latest SNAPSHOT transaction onward. csv files only. a DELETE transaction removes its paths.

- full: rows from the effective files. each run reports added, updated, unchanged and deleted against the previous index.
- incremental: used when the previous indexed transaction is still in the chain and no DELETE came after it. only files from the new transactions are read. an APPEND row whose key is already indexed is a duplicate, an UPDATE row overwrites.
- virtual datasets are read through `recordsOf` and always indexed in full.

## row errors

a failing row is skipped and the type stays `ACTIVE`. `errorCounts` holds totals per kind and `errorSample` holds the first 20 rows with kind, message, transaction, file path, row number and key.

- `NULL_PRIMARY_KEY`
- `DUPLICATE_PRIMARY_KEY`, first row wins
- `TYPE_COERCION_FAILURE` for integer, float, boolean, date and timestamp properties, and empty values on non-nullable properties

a type goes `FAILED` when the primary key is not a dataset column, there is no committed transaction, or reading throws.

## status response

`POST /status/object-type` accepts `{objectTypes: [{rid}]}` or `{objectType: rid}` and returns `{statuses: [...]}`. with no filter it returns every ontology object type plus any dataset-named type already tracked. each status has `objectType`, `objectTypeId`, `datasetRid`, `state`, `rowsRead`, `objectsIndexed`, `lastIndexedTransaction`, `lastIndexedAt`, `lastRun`, `errorCounts`, `errorSample` and `failure`.

the client `BranchSafeStatusService.objectType` also reads `isMigratingFunnelStorageSystem` and `activePipeline`. this service does not return them, so fast edits status stays undefined as before.

`/view/snapshot`, `/view/currentV4`, `/view/currentStreamV3`, `/view/policiesV3` and the direct write schema routes are unchanged.

## not done

- only the `master` branch is indexed.
- the index stores key hashes, not object rows, so object reads still come from the dataset.

## View snapshots

`PUT /view/snapshot` takes `{objectTypes: [{rid}]}`, checks every rid against the known object types and returns `{snapshotId}`. Snapshots persist in the service state map. `POST /view/currentV4` and the other view reads accept that `snapshotId` and answer 404 `ViewService:SnapshotNotFound` for an unknown id. The client contract is the `ViewService.createSnapshot` call in the shipped bundles. No screen in this checkout calls it, because the `explore` app shell is not in the repository, so the test in `server/test/objects-data-funnel.test.ts` is the proof.

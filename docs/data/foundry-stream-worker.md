# stream worker

`foundryStreamWorkerApi` maps to `/stream-worker/api` in `docs/reference/endpoints.json`.

## client contract

the `StreamWorkerService` Conjure client in `982a3f82ad7b4c9a642bba2a8b1511eae31c9e293997e9ca61c45d8f5303c049.js` calls `/stream-worker/api` with the `/stream-worker` service prefix:

- `GET /stream-worker/{runRid}/summary` (`getClusterSummary`): returns cluster status, jobManager/taskManagers pod metadata and pod names for a build/job run.
- `GET /stream-worker/datasets/{datasetRid}/branches/{branch}/job/transactions/hanging` (`getHangingTransactionsForDatasetJob`): returns `{ hangingTransactions, hangingTransactionsByDatasetRid }` for open transactions on the dataset branch so `dataset-app` can detect hanging stream transactions (`DatasetHasHangingTransactions`) and list affected input datasets.
- `POST /stream-worker/updateLogicDependencies` (`updateLogicDependencies`): updates stored streaming logic dependency metadata (`logicVersion`, `jobProfile`, `inMem`, `objectsInActions`, `extraStreamingTimeseries`, `dependencies`) for a dataset branch.
- `GET /stream-worker/{datasetRid}/branches/{branch}/getLogicDependency` (`getLogicDependency`): returns the current logic dependency configuration for a dataset branch (defaulting `logicVersion` to `"0.0.0"`).
- `GET /stream-worker/{runRid}/{podName}/threaddump` (`getThreadDump`): returns `application/octet-stream` JVM thread dump bytes for a worker pod.
- `GET /stream-worker/{runRid}/{podName}/heaphistogram` (`getHeapHistogram`): returns `application/octet-stream` local dataset buffer counts and bytes for that run's committed transaction.
- `GET /stream-worker/{runRid}/{podName}/heapdump` (`getHeapDump`): returns `application/octet-stream` local profile bytes including the committed transaction's file sizes and paths.
- `GET /stream-worker/{runRid}/{podName}/jfr?durationMillis=...&settings=...` (`getJfr`): validates `durationMillis` and returns `application/octet-stream` flight recorder bytes for a worker pod.

in addition, `f89b798076e04b0bf035e3f62426ebfca1cd7e2df306f7173b5839ae6afe0b08.js` links Flink jobs to `/stream-worker/flink-ui/{jobRid}/`, which is served by the companion `flinkUi` service export in `server/services/foundry-stream-worker.ts`, and `GET /stream-worker/api` returns `{ values, nextPageToken: null }` listing cluster summaries for known runs.

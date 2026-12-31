# live dataset view of a stream

A dataset with a stream on a branch reads its rows from the stream log instead of its committed files.

- `server/query/executor.ts`: when `latestStream(datasetRid, branch)` exists and the scan has no `sinceTxnRid`, the scan source is the retained stream records (up to 100000, archived segments included), written to `server/data/stream-live/<view>.ndjson` and read by duckdb with every schema column as text and then cast to the schema type. without a schema the json is read as is. the `stream-archive/` csv files are skipped, because they hold `partition, offset, timestamp, value` and not the schema columns.
- the file is cached per view. the executor keys it on the view's start and end offsets per partition and rereads the log only when a push, retention cut or reset moves them, so repeated scans of a quiet stream do no log reads or file writes. a view whose log is empty has its file removed. the cache is in memory, so the first scan after a restart rewrites the file once.
- `server/services/foundry-stats.ts`: for a stream branch with no `endTransactionRid`, the size panel's `rowCount` is the live view's row count and `sizeInBytes` is the cached file's size. it reuses the cached file, so it adds no log read. column stats stay empty for streams.
- everything that scans through the executor sees the live rows: sql, contour, `previewRows`, time series dataset syncs.
- `server/services/foundry-data-proxy.ts`: `branches/<b>/csv` and `branches/<b>/preview` answer from the executor when the dataset has a stream.
- `server/services/dataset-preview.ts`: `/contour/api/dataset-preview/v2/.../async`, which the dataset app preview tab calls, does the same.
- `server/services/foundry-stream-catalog.ts`: creating a stream on a branch with no committed transaction commits an empty `APPEND` transaction, because the dataset app shows "Empty branch" for a branch without one, even for a live stream.
- `server/services/graphql-gateway.ts`: a stream dataset with no transaction still gets a `CatalogDatasetView`, and `CatalogBranch.jobSpec` carries `workerType`, because the preview page reads `jobSpec.workerType.includes(...)` without a null guard.
- `server/services/foundry-stats.ts`: on a live stream branch the column stats come from the retained record values through `liveRecords` in `server/lib/streams.ts`, and a stream append clears the cached stats jobs of its dataset, so the next compute sees the new rows.
- `server/services/graphql-gateway.ts`: the dataset stats a resource carries use the same live records on master, with one file while the log holds any record.

## browser check

On 2026-11-26 a headless chromium run on port 6309 pushed six records to a new stream and opened `/workspace/data-integration/dataset/preview/<rid>/master`. The preview table showed all six rows with the schema columns. Tests: `server/test/time-series-sync.test.ts`.

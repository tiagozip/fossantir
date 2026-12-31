# time series syncs

File: `server/services/time-series-sync.ts`. Tests: `server/test/time-series-sync.test.ts`.

The client calls `TimeSeriesSyncServiceV3` through `fetchClient(..., "timeSeriesCatalogApi")`, so every route lives under `/time-series-catalog/api/v3/syncs`. A sync copies time and value pairs out of a dataset or a stream into the postgres point store (`server/lib/ts-points.ts`), keyed by the value of the series id column.

## where the shapes come from

The ai-fde dataset import flow (`c3a03945...`) is the only bundle that reads these responses. It shows:

- `createSync({ parent, name })` is read as `{ syncId, version }`.
- `updateSync(syncId, request)` sends `{ type: "dataset" | "streaming", [type]: { previousVersion, isScheduleEnabled, updateInputs, updateSparkProfiles, updateFlinkProfiles, skipWritingPerSeriesInfo } }` and reads `{ version }`. `updateInputs` is `{ type: "replace", replace: { type: "onDemand", onDemand: [input] } }`.
- an input is `{ id: datasetRid, seriesIdColumn, valueColumn, timeColumn, ingestionTimeColumn? }`, and a time column is `{ type: "timeType", timeType: { name } }` or `{ type: "longType", longType: { name, timeUnit } }`.
- `getSyncCreationInfo({ datasetRid, branch, syncType })` is read as `{ canSyncBeCreated, datasetFormat }`.
- `getSyncInfo(syncId)` is read as `{ sync: { id, version, configuration }, projectRid, scheduleId, allowedTransformProfiles, valueColumnTypes }`. `configuration` is `{ type, [type]: { inputs: { type: "hydrated" | "onDemand", ... } } }` and `allowedTransformProfiles` is `{ type: "spark", spark: [] }` or `{ type: "flink", flink: [] }`.
- `valueColumnTypes` is read as a map from input rid to the schema type of the value column, and the ontology config page compares it with the current column type. it is filled from the dataset schema.
- `getSyncRun` and `getLatestCompletedSyncRun` are read as `{ id, syncV2: { syncId }, startTime, status, viewInfo }` or null, and `status` is visited as `succeeded`, `failed` or `inProgress`.

## endpoints

| method | path | notes |
| --- | --- | --- |
| GET | `/preallocate` | a new sync rid as a json string |
| POST | `/create`, `/create-preallocated` | creates an empty sync and a compass resource of type `TIME_SERIES_SYNC` |
| GET | `/{id}/latest`, `/{id}/version/{v}` | the sync view |
| POST | `/latest/batch` | `[ids]` or `{ syncIds }`, answers `{ syncs: { id: sync } }` |
| POST | `/get-sync-creation-info` | `datasetFormat` is `STREAM` when the dataset has a stream, else `CSV`. a streaming sync needs a stream |
| GET | `/info/{id}` | also returns `livePointsWritten` |
| PUT | `/{id}` | applies an update body without the version check |
| POST | `/{id}/update` | 409 `Default:Conflict` when `previousVersion` is stale |
| POST | `/{id}/allow-overwrite` | 204 |
| GET | `/allowedSyncTypes`, `/allowedSyncTypes/{datasetRid}` | a list of `dataset` and `streaming` |
| POST | `/{id}/runs/create` | runs the sync now and returns the run |
| GET | `/skipWritePerSeriesInfo/{projectRid}?syncId=` | `{ value: true, reason: "SYNC_CONFIGURATION" }` when the sync was updated with `skipWritingPerSeriesInfo: { type: "replace", replace: true }`, else `{ value: false }`. the sync settings page reads `value` and `reason` |
| PUT | `/{id}/runs/{runId}/checkpoints/{inputRid}` | stores the body under `checkpoints[inputRid]` on the run, 204. 400 when the rid is not a sync input |
| PUT | `/{id}/migrate-streaming-sync` | 204 for a streaming sync and bumps the version, 400 for any other type |
| GET | `/{id}/runs/latest`, `/{id}/runs/{runId}` | `excludeFailedRuns=true` skips failed runs, null when there is none |

Unknown syncs answer 404 `TimeSeriesCatalog:SyncNotFound`.

## how a sync writes points

- a run of a dataset sync scans the dataset through the query executor (up to 100000 rows). a run of a streaming sync reads the retained stream records. `viewInfo[datasetRid].pointsWritten` counts the points.
- a streaming sync also listens to `onStreamAppend`, so every record pushed to the stream proxy on `master` lands in the point store right away. `livePointsWritten` on `getSyncInfo` counts those.
- the time is a timestamp column (ISO string or epoch ms) or a long column scaled by `timeUnit`. the value is a number when it parses as one, else the string. rows without a series id, time or value are skipped.

## storage

Syncs and their last 50 runs live in the postgres kv table under namespace `time-series-sync`, key `state`. Writes are serialised in process.

## browser check

On 2026-11-26 a headless chromium run on port 6309 created a dataset, a stream, a streaming sync and ran it. `/workspace/time-series-catalog-app` showed the new sync in the "Time series syncs" count, and `/time-series-catalog/api/points/v1/query/pump-1` returned the five backfilled points and the one pushed after the sync was configured.

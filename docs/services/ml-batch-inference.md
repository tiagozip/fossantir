# ML batch inference

`/foundry-ml-live/api/batchInference` is a fossantir extension under the ML live prefix. it is not a recovered Foundry contract, no bundle calls it, and the shapes below are ours. the service lives in `server/services/ml-batch-inference.ts`. the router picks the longest matching prefix, so it does not overlap `foundry-ml-live.ts`.

## endpoints

- `POST /foundry-ml-live/api/batchInference` creates a job. body: `modelRid`, `versionRid` (optional, defaults to the latest trained version), `inputDatasetRid`, `branch` (defaults to master), `outputDatasetRid`, `featureMapping` (model feature name to input column, unmapped features use their own name), `outputColumn`, `chunkSize` (optional, 1 to 10000, default 1000). returns the job in status `QUEUED`.
- `GET /foundry-ml-live/api/batchInference` lists jobs, newest first, as `{values, nextPageToken: null}`.
- `GET /foundry-ml-live/api/batchInference/{jobRid}` returns one job.
- `POST /foundry-ml-live/api/batchInference/{jobRid}/cancel` stops a queued or running job and returns it with status `CANCELED`. a finished job returns 409.

validation errors return 400 `FoundryMlLive:InvalidBatchInferenceJob`, unknown jobs 404 `FoundryMlLive:JobNotFound`.

## job shape

`rid`, `modelRid`, `modelVersionRid`, `inputDatasetRid`, `branch`, `outputDatasetRid`, `featureMapping`, `outputColumn`, `chunkSize`, `status` (`QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`, `CANCELED`), `rowsTotal`, `rowsProcessed`, `progress` (0 to 1), `transactionRid`, `error`, `createdAt`, `startedAt`, `finishedAt`, `createdBy`. jobs persist through `persistentMap` under the `ml-batch-inference` namespace. a job that was queued or running when the server restarted is marked `FAILED` on the next load.

## how a job runs

1. resolve the trained version through the models service, using its `/models/api/models/{rid}/versions` listing for the feature names and task.
2. count the input rows, then read the input in `chunkSize` pages with `limit` and `offset` over `scan` through `server/query/executor.ts`.
3. check that every mapped feature column exists and that `outputColumn` is not already in the input. a miss fails the job with `missing columns`.
4. predict each chunk through the models service predict endpoint, which calls `predict` from `server/lib/model-training.ts`. the trained artifact map in `models.ts` is not exported, so the service goes through the handler instead of reading records directly.
5. cancel is checked between chunks and before the commit. nothing is written for a canceled or failed job.
6. all rows are written as one committed `SNAPSHOT` transaction on the output dataset branch, with a schema made of the input columns plus the prediction column (`DOUBLE`, or `STRING` for classification). the commit mirrors the private `commit` in `pipeline-executor.ts`.

## limits

output rows are held in memory until the commit, so very large inputs are bounded by server memory. the output dataset and its branch must already exist. only `SNAPSHOT` writes are supported. paging without an `order by` relies on duckdb returning csv rows in insertion order, which holds for the local engine.

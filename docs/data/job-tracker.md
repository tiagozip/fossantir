# job-tracker

prefix `/job-tracker/api` (service key `jobTrackerApi`). file: `server/services/job-tracker.ts`.

every store dataset with a committed transaction reports one SUCCEEDED seeded run, derived from its latest committed transaction. build and job ids are `ri.foundry.main.build.<name>-seed` and `ri.foundry.main.job.<name>-seed`. build2 (`/build2/api`) uses the same seed id pattern.

builds started at runtime, including pipeline builds and scheduler run-now, are read from the `build2/runs` list in the `kv` table. each reports its real status, SUCCEEDED or FAILED, and its build and job ids. `runs()` in `server/services/job-tracker.ts` returns seeded and runtime runs together, and the failed count and the status filter use the run's status.

## endpoints
- `POST /jobs` (getJobsOverview): body `{ jobFilter: { outputDatasetRids, branchIds, statuses, buildIds, userIds }, limit }`, returns `{ jobDetails: [{ jobId, buildId, status, branchId, outputDatasetRids, startedTime, finishedTime, ... }], nextPageToken }`. the dataset preview and health screens read `jobDetails[0].jobId`.
- `POST /jobs/mostRecentJobsForDatasets` and `.../V2`: returns `{ [datasetRid]: jobDetail }`.
- `GET /jobs/allJobTypes` returns distinct transaction types currently in the shared store; `GET /jobs/allTransformTypes` returns distinct transform types from tracked runs. transform details currently report `SNAPSHOT`.
- `POST /jobs/driverLog`: streams driver or data-ingestion log bytes for `{ datasetRid, transactionRid, fileRange, logType }`, slicing to `fileRange.min..max` when specified. `foundry-catalog` transaction file listings also expose `_/_logs/_<transactionRid>/driver/_driver.log` so the Logs panel loads driver logs.
- `POST /builds` (getBuildsOverview): body `{ buildFilter: { datasetRids, jobDatasetRids, branchIds, buildStatuses, buildIds, userIds }, limit }`, returns `{ buildDetails, nextPageToken }`. contour reads `buildDetails[0].buildStatus`.
- `POST /builds/bulk`, `/builds/bulkV2`: map of filter key to `{ buildDetails, nextPageToken }`.
- `POST /builds/summary`: counts plus `buildDetails`.
- `GET /builds/{buildId}`: one build detail, 404 `JobTracker:BuildNotFound` otherwise.
- `GET /stats/builds/{id}`, `GET /stats/jobs/{id}`, and `POST /stats/jobs`: returns `estimatedDuration`, `typicalDuration`, historical `dataPoints`, and `jobStats` mapped by job spec and job RIDs.

filters that are empty match everything. a status filter matches the run's own status, so a FAILED build matches only a FAILED filter. the exact field set of `JobDetails` and `BuildDetails` is inferred from client reads (`jobId`, `buildStatus`, `startedTime`), not from a captured body.

## browser repairs, 2026-11-13

the Builds overview uses GraphQL, while the build detail uses Conjure. the initial page crashed reading `buildsV2.nextPageToken` because its query was absent. the object selector used a different `LoadPreview` definition from the one in the shared manifest and crashed reading an icon's `color`.

`server/data/job-tracker-queries.json` contains the app's queries with their fragment dependencies. keys combine the captured hash and operation name because several operations share one document hash. this avoids replacing another app's query with the same name. `scripts/job-tracker/extract-queries.ts` regenerates this file from the cached job-tracker bundle without network access.

`jobTrackerResolvers` in `server/services/job-tracker.ts` supplies these GraphQL fields:

- `buildsV2` returns `{ values: BuildReport[], nextPageToken }`. each report has `rid`, `status`, `started: { time, user }`, `finishedAt`, `jobs`, and `outputs: { values, totalNumberOfResults, nextPageToken }`.
- each `JobOutput` has `rid`, `name`, `resource`, `branch`, and `branchName`. resource metadata uses the shared Compass model.
- `build`, `job`, and `jobs` use the same seed identifiers as the REST endpoints. `jobs` returns a `results` array. seed and runtime reports expose `canCancel` and `canRerun` permissions, and `build2` manager endpoints rerun builds (`POST /build2/api/manager/rerun-build`) and cancel builds or jobs (`DELETE /build2/api/manager/builds/{buildRid}` and `/jobs/{jobRid}`).
- `jobTypes` and `transformTypes` list `SNAPSHOT`.

build filters are alternatives within the filter array and conjunctions within each filter. they support users, statuses, build identifiers, output resources, job outputs, input resources (`buildInputRids` in GraphQL and `inputDatasetRids` in REST, derived from upstream dataset link relationships), branches, excluded branches, job and transform types, excluded types, and start/finish bounds. pagination uses a stable numeric offset. sorting supports start time, finish time, and duration in either direction.

`GET /builds/{buildId}` now includes `jobs`, `outputDatasets`, `inputDatasetRids`, `restrictedJobCount`, and a display-name `user`. each job includes `jobSpecId`, `submittedTime`, output dataset names under `securedProperties`, and output transaction references. statistics endpoints populate `estimatedDuration`, `typicalDuration`, `dataPoints`, and `jobStats` keyed by job spec and job RIDs. build2 run reports and GraphQL `runs` include `QUEUED`, `INITIALIZING_MODULE`, `RUNNING`, and `COMMITTING_TRANSACTIONS` stages (`BUILD2` and `TRANSFORMS_WORKER`) so the Gantt chart and job overview timeline render granular execution stages.

GraphQL completion preserves explicit null relationships where the client can handle them. the overview table reads `__typename` through generic object type selectors and schedule fragments, so output resources now carry non-null status metadata, branch resource icons, and sync worker dataset metadata, and unscheduled overview builds use a `NoScheduleRun` sentinel instead of raw `null`. job specs populate `AuthoringWorkerDetails` with repository, commit, file metadata, and sync dataset branch metadata so view-code links, output selectors and job spec inspections resolve cleanly.

## port verification, 2026-11-13

re-applied `todo/port-job-tracker` onto current main. kept main's bulk-build array handling, null relationship completion, and other apps' gateway resolvers and query documents. enriched existing job and output fields without duplicate declarations.

headless Playwright reproduced the overview error screen before the port. the cached client reads `buildsV2.nextPageToken` at `f89b7980...js:1:1071418`. after the port, `/workspace/job-tracker` renders eight seeded builds on port 5513, the Running tab is empty, and Finished restores the rows. the products build detail renders its output dataset, succeeded status and Gantt chart with no console errors.

`PORT=5513 bun test server/test` passes all 339 tests after installing the declared server dependencies. `npx biome lint` passes on all changed JavaScript, TypeScript and JSON files. main already implements the monitored-items endpoint, so the old stub report was not carried forward. telemetry and schedule-history stubs remain in `docs/todo.md`. this checkout had no job-tracker port item to delete.

`scripts/job-tracker/verify.cjs` uses `chromium.launch()` and restricts browser requests to localhost:5513. the dev server used `PORT=5513 bun run server/index.ts`. no bundle or capture changes are included in the commit.

## logs for builds without a pipeline

the Logs panel opens from the job row's Telemetry button. it lists `_/_logs/_<transactionRid>/` in the job's output transaction through `foundry-catalog` `files/paged2`, and opening `driver/_driver.log` posts `/job-tracker/api/jobs/driverLog`. `startRun` records no transaction when no pipeline targets the dataset, and before this change the run's output transaction was `""`. the client then listed `transactions//files` and showed only the "Job status" tab. `runs()` now falls back to the latest transaction committed on the run's branch at or before the run finished. the driver log names whichever run wrote that transaction.

the job tracker bundle never calls `/jemma/api`. Jemma builds are the code repository builds, and they do not appear in the job tracker. no job tracker path leaves a build WAITING: `startRun` finishes synchronously with SUCCEEDED or FAILED.

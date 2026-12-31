# Build2 DAG orchestration

`runBuildGraph(targets, options)` in `server/services/build2.ts` runs a set of datasets as one dependency graph. The `submitBuild`, `submit-build-on-behalf`, `submit-scheduled-build`, `rerun-build` and `resolveBuild` routes call it. `runDatasetBuild`, `runBuild` and the create-build route still call the single-dataset `startRun`.

## Graph resolution

`resolveBuildGraph` takes the target datasets and, with `includeUpstream`, adds every upstream dataset found through `inputDatasetsOf` (pipeline inputs, ontology links and the explicit edges from `server/lib/dependency-graph.ts`) and the lineage graph. Without it only the targets run, ordered among themselves. Jobs are ordered topologically. Datasets in a cycle get a FAILED job with the error `dependency cycle between datasets`.

## Execution

Each job is its own build and job record, created as WAITING in topological order, with `graphRid` and `dependsOn` added. Jobs start when all dependencies SUCCEEDED, with at most `concurrency` running at once (default 4). `exec` defaults to `runPipelineBuild` and can be injected for tests.

## Staleness

When a job starts it records `inputTxns`, the last committed transaction rid on each input dataset. If the last successful run of that dataset and branch has the same `inputTxns`, and the output dataset has not committed anything since that run, the job is SUCCEEDED with `skipped: true` and no work. `force: true` disables this. A dataset with no inputs is skipped once it has built successfully, unless forced.

## Failure, cancel and retries

A failed job (after `retries` extra attempts, a number or a per-dataset map) is FAILED with the last message in `error`. Every transitive dependent becomes CANCELED with `cancelReason` naming the upstream dataset. `POST /builds/{rid}/abort` and `DELETE /manager/builds/{rid}` on any job of a graph cancel every WAITING or RUNNING job in it. A job already executing is not interrupted, but its result is discarded even when its executor returns after the abort. The cancellation test waits on an execution gate rather than a wall-clock delay, so contention does not race the abort.

## Request fields and report fields

`submitBuild` accepts `force`, `concurrency`, `retries` and `includeUpstream`. Job reports gain `graphRid`, `dependsOn`, `attempts`, `skipped` and `cancelReason`, and `jobDetails` shows the cancel reason or skip note. Status names stay within the existing set (`WAITING`, `RUNNING`, `SUCCEEDED`, `FAILED`, `CANCELED`). The client also knows `DID_NOT_RUN`, which is not emitted yet.

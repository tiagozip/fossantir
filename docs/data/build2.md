# build2

service key `build2Api`, prefix `/build2/api`, implemented in `server/services/build2.ts`. it backs four conjure services: BuildService (`/builds`), BuildInfoService (`/info`), BuildManagerService (`/manager`) and JobSpecService (`/jobspecs`). the job tracker ui (`BuildStateService`, `JobsService`) is a different api, `jobTrackerApi`, and is not covered here.

## data model

there is no dedicated relational build table in the store, but runtime and seeded runs are persisted and reported through `server/lib/build-runs.ts` plus the `kv` entry `build2/runs`. every dataset in `resources` with a committed transaction reports one seeded run: build `ri.foundry.main.build.<name>-seed`, job `ri.foundry.main.job.<name>-seed`, status SUCCEEDED, timestamps taken from the last committed transaction. these seeds are derived on each read and never written.

a build triggered at runtime is appended to `buildRuns` in `server/lib/build-runs.ts` and saved to the `kv` table under `build2/runs`, so it survives a restart. `startRun` runs the output's pipeline first, see [pipeline-executor.md](pipeline-executor.md). a dataset that no pipeline targets finishes as SUCCEEDED with no transaction, as before. a pipeline build finishes as SUCCEEDED with the new transaction id, or as FAILED with the executor's message in `error`.

`startRun` is async, so the build endpoints and the scheduler's run-now wait for the executor before they answer.

## endpoints

- `GET /builds/graph`: returns `{ builds, values, jobs, buildStatus, jobStatus, nextPageToken }` filtered by `repositoryRid`, `ref`, `startBuildRid` and `pageSize`
- `POST /builds/batch/status-report`: `{ buildRids }` or a rid list in, map of buildRid to `{ buildRid, buildStatus, status }`
- `POST /builds/batch/builds-for-jobs`: `{ jobRids }` or a job rid list in, map of jobRid to buildRid
- `POST /builds`: triggerBuild, body `{ datasetRid, branch }`, returns a build summary
- `GET /builds/{buildRid}/full-summary`: `{ buildRid, buildStatus, branch, jobs: [{ jobRid, jobStatus }] }`
- `POST /builds/{buildRid}/abort`: marks the build as `CANCELED`, persists it and returns 204
- `GET /builds/{jobRid}/{step}/logs` and `GET /builds/{jobRid}/code-scan-report`: stream step logs or a JSON code scan report for the job
- `GET /info/builds2/{rid}`, `GET /info/builds/{rid}`: build report
- `POST /info/builds`: batch of build reports as a map keyed by rid
- `GET /info/jobs3/{rid}`, `GET /info/jobs/{rid}`: job report
- `POST /info/jobs3`, `POST /info/jobs`: batch of job reports as a map keyed by rid
- `GET /info/jobs3/{rid}/runs`, `POST /info/jobs3/runs`: run reports, one entry per job
- `GET /info/jobs/{rid}/can-view-report`: `true` when the job exists
- `POST /info/builds/running`: running builds filtered by `datasetRids`, `buildRids` and `branch`
- `GET /info/events/offset`: current event offset (`allRuns().length`)
- `POST /info/builds/decorated` and `POST /info/jobs/decorated`: decorated build and job reports (with `jobReports` and `jobSpec`)
- `GET /info/build-groups/{rid}` and `POST /info/groups`: build group reports with `branchFallbacks`
- `POST /info/queues`: map of `datasetRid` to `{ datasetRid, branch, jobRids, maximumResources, usedResources }`
- `POST /info/events`: `{ events, lastSeenOffset }` returning `buildStatusChanged` events after `lastSeenOffset`
- `POST /manager/runDatasetBuild/branches/{branch}` and `runBuild`: starts a run, returns `{ buildRid }` (this is what contour calls)
- `POST /manager/submitBuild`, `submit-build-on-behalf`, `submit-scheduled-build`, `rerun-build`, `resolveBuild`: same, returns `{ buildRid }`
- `GET /manager/can-*`: checks whether the target build or job exists (and is not already canceled for `can-cancel-jobs-in-build`)
- `POST /manager/can-*`: returns a map of `{ [rid]: boolean }` for the requested build or job rids
- `POST /manager/get-policies` and `GET /manager/policies/{datasetRid}`: returns `DatasetBuildPolicy` (`{ defaultBuildPolicy, branchBuildPolicies }`) persisted in `kv` under `build2/policies`, updated by `POST /manager/set-policies` and `POST /manager/remove-policies`
- `DELETE /manager/builds/{buildRid}` and `DELETE /manager/jobs/{jobRid}`: cancels the build or job and returns 204
- `GET /jobspecs/datasets/{datasetRid}`: `[ { jobSpec } ]` when a run exists, 204 otherwise
- `POST /jobspecs/get-jobspec-for-dataset`: `{ jobSpec }` for the latest run on the requested dataset and branch, or 204 when none exists
- `POST /jobspecs/get-jobspecs-for-datasets`: `{ [datasetRid]: { jobSpec } }` for each dataset with a run on the requested branch, and absent otherwise, so the client takes its "JobSpec not found" path for the rest. the wrapper carries `permissions.canRun`
- `POST /jobspecs/get-jobspecs-for-datasets-and-branches`: array-shaped response aligned with the request array, with `null` for missing specs
- `POST /jobspecs/get-jobspecs`: map of requested `jobSpecRids` to current graph specs; `POST /jobspecs/get-historical-jobspecs` remains the compact historical shape
- `POST /jobspecs/branches/{branch}/downstream-jobspecs` and `/upstream-jobspecs`: graph job specs discovered from pipeline target inputs and seeded ontology-link inputs. the node variants return `{ rid, jobSpecRid, datasetRid, branch }` nodes. connecting spec and node operations intersect the upstream and downstream walks.
- `POST /jobspecs/put-jobspecs`, `/put-jobspecs2`, `/put-jobspecs-on-behalf-of` and `/put-historical-jobspec` persist caller-supplied specs in postgres-backed `kv` state. current and historical reads preserve the submitted worker, computation, input and output fields. both remove variants delete current specs. the `can-edit`, `can-put` and `can-remove` operations evaluate write access to all referenced datasets.
- `POST /jobspecs/get-branches`: branch list for a single `datasetRid`, or a map for `datasetRids`; `POST /jobspecs/has-job-spec-with-sever`: boolean based on local runs
- `POST /jobspecs/can-*`: map of requested `jobSpecRids` to booleans
- `GET /jobspecs/events/offset` and `POST /jobspecs/events`: offset and `jobSpecUpdated` events derived from local runs
- unknown build or job rids return a 404 conjure error `Default:NotFound`

## build header gate

the Build button on a dataset header reads `CatalogBranch.jobSpecForBranchOrAncestors` from the GraphQL gateway, not the REST job spec. `catalogBranch` in `server/services/graphql-gateway.ts` returns `{ rid, _id, permissions: { canRun: true } }` when `hasJobSpecOn` finds a run on that branch, and null otherwise. a null value leaves the button out, which is what the flights header showed before. the flights dataset shows Build now because its seeded run exists.

## shapes inferred

the bundles only show a few fields. the client reads `jobStatus` and `jobDetails` on a job report, `buildStatus` and `buildId` on build details, `jobs[].jobStatus` on a build summary and `status` and `rid` on a build report. each report carries both spellings (`rid` and `buildRid`, `jobStatus` and `status`) so either reader works. status values follow the client enums: WAITING, RUNNING, SUCCEEDED, FAILED, CANCELED and so on. batch endpoints now prefer the recovered wrapper names (`buildRids`, `jobRids`, `buildGroupRids`, `datasetRids` and `jobSpecRids`) but still accept bare arrays for older tests and clients.

## not covered

the exact success envelopes for the write operations are inferred because no captured body exists. the File menu on a dataset gets a Build item from a bundle alias (`docs/apps/dataset-app.md`). a dedicated normalized build table is still absent, but abort, logs, code-scan reports, build policies and derived job specs are covered by the mounted routes above.

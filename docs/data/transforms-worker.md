# transformsWorkerApi

`docs/reference/endpoints.json` maps `transformsWorkerApi` to `/transforms-worker/api`.

## endpoints

`GET /transforms-worker/api` returns `{"values":[],"nextPageToken":null}`.

### TransformsWorkerJobStatusService

- `GET /transforms-worker/api/job-status/resource-constraints-mode` (`getResourceConstraintsMode`): returns `"RESOURCE_QUEUES"`. consumed by Job Tracker and Resource Management to enable resource queue views.
- `GET /transforms-worker/api/job-status/queue-state/v2/{jobRid}` (`getQueueStateV2`): resolves the job against `job-tracker` runs, scopes the resource queue to the dataset's parent project/folder (or dataset), and returns `{ isSupported: true, queueState: { queueRid, maximumResources, usedResources, runningJobs, queuedJobs } }` where each job entry carries `{ jobRid, status, computeResources: { vCpus, vGpus } }`. returns `{ isSupported: false, queueState: null }` when the job RID does not match any run.
- `GET /transforms-worker/api/job-status/queue-state/queue-rid/{queueRid}` (`getQueueStateByRid`): resolves a resource queue RID (`ri.resource-policy-manager.main.resource-queue.<rid>`, a resource RID, or `default`) and returns the queue state object (`queueRid`, `maximumResources`, `usedResources`, `runningJobs`, `queuedJobs`, plus `isSupported` and `queueState`). returns HTTP 404 `Default:NotFound` when the resource does not exist.

### TransformsWorkerAdjudicationInfoService

- `GET /transforms-worker/api/adjudication-info/module-versions/{moduleType}` (`getModuleVersions`): returns `{ moduleType, defaultVersion, latestVersion, runnableVersions }` for the requested module type (`spark-module`, `magritte-build1`, `magritte-build2`, etc.), consumed by the Job Tracker "Run job as debug" dialog (`transforms-worker.property.module-versions`).
- `POST /transforms-worker/api/adjudication-info/successful-versions` (`getSuccessfulVersionsOfJob`): accepts `{ jobRid, datasetRid, branch, moduleType, jobRids }` and returns `{ jobRid, moduleType, successfulVersions, runnableVersions, versions }` derived from succeeded runs on the target dataset and branch.

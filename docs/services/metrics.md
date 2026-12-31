# MetricsService

`POST /job-tracker/api/metrics/builds` is implemented in `server/services/job-tracker.ts`. It reuses the service's real build runs and build-filter logic (dataset, input, branch, status, build, user and schedule filters, including branch and user exclusions and OR filters with build deduplication; an empty OR matches no builds) and returns `{stats: {bucketKey: {total}}}`. The default bucket groups by output dataset; `statusBucket` groups by build status.

The client exposes this method alongside `POST /metrics/jobs`. The build response shape is inferred from the neighboring job metrics operation. `server/test/job-tracker-metrics.test.ts` dispatches through the job tracker router and checks counts from seeded runs, filtering and an empty result. The test also persists a running build in the shared build store, transitions it to failed, filters by branch and status, and verifies removal changes the counts. The tracer records compute for the successful operation.

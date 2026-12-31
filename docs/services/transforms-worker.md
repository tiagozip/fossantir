# transforms-worker

`TransformsWorkerJobStatusService` and `TransformsWorkerAdjudicationInfoService` are served at `/transforms-worker/api` by `server/services/transforms-worker.ts`.

`GET /job-status/resource-constraints-mode` reads the `resource-constraints-mode` key from the `transforms-worker` namespace in PostgreSQL (`kv`), seeding `"RESOURCE_QUEUES"` when absent.

`GET /adjudication-info/module-versions/{moduleType}` resolves runnable, default and latest versions from the `module-versions` map in the `transforms-worker` namespace in PostgreSQL, seeding the default Spark and Magritte version lists when absent.

`server/test/transforms-worker-ops104.test.ts` verifies that persisted overrides in `kv` change the responses of both operations.

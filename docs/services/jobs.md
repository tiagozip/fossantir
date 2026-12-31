# JobsService

Mounted at `/job-tracker/api`, using the existing dataset transactions and postgres-backed `build2/runs` store.

- `POST /jobs` evaluates `jobFilter` (output/input datasets, branches, statuses, build/user/transaction IDs and start-time bounds), sorts newest first and applies `limit`.
- `POST /jobs/mostRecentJobsForDatasets` accepts a dataset RID array and the optional `Job-Status` header.
- `POST /jobs/mostRecentJobsForDatasetsV2` accepts the client JobFilter shape, including `outputDatasetRids`, `branchIds`, `statuses` and `buildIds`.

Both recent operations select the newest matching run per requested dataset, not the first seed run. Unknown datasets are omitted; an empty request produces an empty map. Existing `datasetRidsAndBranches` compatibility is retained.

The client contract is recovered from the `JobsService` bridge calls and call sites in the frontend corpus. No job response exists in `server/captured`. Job details retain the existing inferred response shape.

Verification: `server/test/jobs-operations.test.ts` persists a newer FAILED run, asserts latest selection, branch/status filtering, successful-history lookup and missing dataset behavior.

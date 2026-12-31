# Table jobs

`JobService` is bound to `tablesApi` (`/tables/api`) in bundle `f89b7980...js`.

- `GET /tables/api/jobs/{jobRid}` returns the stored `externalLinks` and `queries` for a job from the `table-jobs` key-value namespace, merged with build run `status` and `outputDatasetRids` when present, or `404 Default:NotFound` when the job is unknown.
- `PUT /tables/api/jobs/{jobRid}` merges reported `externalLinks` and `queries` (keyed by `tableRid` or `outputTableRid`) into the `table-jobs` key-value namespace.
- `POST /tables/api/jobs/batch` accepts an array of job RIDs or `{ jobRids }`, returning `{ externalLinks, jobs }` for known stored or tracked jobs.

No captured responses exist for `JobService`; `externalLinks` follows the client property-plugin reader (`bigquery`, `databricksSparkStage`, `snowflake`, `url`), while the `PUT` payload fields are inferred. `server/test/table-jobs.test.ts` verifies single and batch reads, persistence, isolation and build-run fallback through router dispatch. The r16 verification additionally reports queries for two tables on the same job and verifies that both links and queries survive the second write. The r17 pass binds `JobService` to `tablesApi` in the operation extractor and additionally checks that the single-job endpoint reads persisted build runs without reported queries. All three operations returned successful PostgreSQL-backed traces.

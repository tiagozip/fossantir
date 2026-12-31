# Code check results

`CodeChecksResultService` is implemented by `server/services/data-health.ts` under `/data-health/api`, using its existing PostgreSQL-backed state. See [checks-monitoring.md](checks-monitoring.md) for the inferred response shapes.

- `POST /code-checks/results/registrationRid/{registrationRid}/jobRid/{jobRid}` persists a run and derives its status from its results. Republishing the same run within its job and registration replaces it; cross-job reuse returns 409.
- `GET /code-checks/results/runRid/{runRid}` reads the stored run.
- `POST /code-checks/results/batch/runs` selects requested runs and omits missing IDs.
- `POST /code-checks/results/batch/jobs/summaries` computes per-job totals and pass/fail counts.

`server/test/code-check-results.test.ts` calls all four through router dispatch, checks conflict isolation, replaces a failed result with a passing result, verifies both batch request forms, confirms summaries do not double-count replacements, and reads the stored result from PostgreSQL. Tracing shows PostgreSQL for publishing and shared data-health memory or compute for reads. These operations already existed despite their unresolved/unhandled inventory labels. The r16 verification also publishes an independent failed run to a second job and checks that its summary remains isolated from the first job's passing replacement.

Results of a job are only returned to callers who can read its dataset, and publishing for a known job needs write access to that dataset.

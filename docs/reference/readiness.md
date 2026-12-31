# Production readiness checklist

Each item is pass or fail. "Verify" says how to check it, "State" is where it stands today. Items marked (security-tenancy) belong to that agent, the rest belong to prod-hardening. Update the state in the same commit that changes it.

## Database

| id | item | verify | state |
| --- | --- | --- | --- |
| db-01 | Migrations are versioned files applied in order, each in its own transaction | read `server/db/index.ts`, run `bun test server/test/migrations.test.ts` | pass |
| db-02 | Applied migrations are checksummed and an edited file is refused at boot (up-check) | `migrations.test.ts` edits an applied file and expects `migrate()` to reject | pass |
| db-03 | Concurrent boots cannot double-apply a migration (advisory lock) | `migrations.test.ts` runs two `runMigrations` in parallel and counts applied rows | pass |
| db-04 | Every multi-row write runs in one transaction, including the store flush, through `transaction()` from `server/db` | `store-flush.test.ts`, `transaction.test.ts`, `accounts-atomic.test.ts`. Stream compaction, reset, create and remove use one transaction each | pass |
| db-05 | Indexes cover the hot query paths (parent lookups, audit by time and actor, sessions by user, kv by namespace) | `indexes.test.ts` asks `pg_indexes` for each expected index | pass |
| db-06 | Connection pool has a max, an idle timeout and a connect timeout, all configurable and validated | `config.test.ts` and `server/db/index.ts` | pass |
| db-07 | `scripts/backup.sh` and `scripts/restore.sh` exist and a round trip is tested | `backup-restore.test.ts` dumps a scratch database, restores it into another and compares row counts | pass |
| db-08 | No json-file or in-memory store holds durable state, the data dir holds only content-addressed file bytes | `durable-state.test.ts` scans `server/lib` and `server/services` for file writes outside the data dir | pass |
| db-09 | `migrate()` runs once per process, not per read | `migrations.test.ts` calls `kvGet` 50 times and counts `schema_migrations` selects | pass |
| db-10 | Database errors on the request path return a 503 with a retry hint, not a stack trace | `db-outage.test.ts` | pass |
| db-11 | A stale or failed flush is surfaced in readiness and metrics | `store-flush.test.ts` and `ops.test.ts` | pass |

## Ops

| id | item | verify | state |
| --- | --- | --- | --- |
| ops-01 | `GET /healthz` is public and returns 200 while the process is up | `ops.test.ts` | pass |
| ops-02 | `GET /readyz` is public and returns 503 until migrations ran and the database answers | `ops.test.ts` | pass |
| ops-03 | `GET /metrics` serves Prometheus text with request counts, latency histogram, in-flight, pool and flush gauges, gated by admin session or `FOSSANTIR_METRICS_TOKEN` | `ops.test.ts` | pass |
| ops-04 | Logs are one JSON object per line with a request id, method, path, status and duration | `ops.test.ts` captures stdout | pass |
| ops-05 | Every response carries `x-request-id`, and an inbound valid id is reused | `ops.test.ts` | pass |
| ops-06 | Every public endpoint is rate limited, reads included | `rate-limits.test.ts` hits `/login/password`, `/healthz`, a GET api and expects 429 past the limit | pass |
| ops-07 | SIGTERM drains in-flight requests, flushes the store, closes the pool and exits 0 | `shutdown.test.ts` | pass |
| ops-08 | Config is validated at boot and a bad value exits with a readable list of every problem | `config.test.ts` | pass |
| ops-09 | A load test script states a threshold and fails when it is missed | `scripts/loadtest.ts`, run output recorded below | pass |
| ops-10 | Unhandled rejections are logged and counted, uncaught exceptions are logged and exit 1 | `process-guards.test.ts` runs a fixture that does both | pass |
| ops-11 | The server has request timeouts and the websocket idle timeout is set | read `server/index.ts` | pass |
| ops-12 | The full suite is green and files cannot affect each other: each test process gets its own database, data dir and sqlite state, and `bun run test` runs one process per file in parallel | `bun run test` prints 0 failing files, repeated runs at 12 and 24 jobs agree | pass |

## Security

| id | item | verify | state |
| --- | --- | --- | --- |
| sec-01 | Secrets, tokens and cookies never appear in logs or audit rows | `logging-secrets.test.ts` logs in, makes cookie and bearer calls, then greps the server output and every `audit_log` row for the password, session cookie and tokens (security-tenancy) | pass |
| sec-02 | The session cookie is HttpOnly, SameSite and Secure on https | `security-hardening.test.ts` | pass |
| sec-03 | The JWT cookie is SameSite and Secure on https, and not HttpOnly because the client reads it from `document.cookie` | `security-hardening.test.ts` | pass |
| sec-04 | Cookie-authenticated writes from a foreign origin are refused, bearer requests are unaffected | `security-hardening.test.ts` | pass |
| sec-05 | JSON bodies have a size cap well below the 32 MB upload cap, uploads keep the cap | `security-hardening.test.ts` | pass |
| sec-06 | `bun audit` reports no vulnerabilities | `bun audit` | pass |
| sec-07 | Security headers (nosniff, frame options, referrer policy) on every response | `ops.test.ts` | pass |
| sec-08 | Tenant isolation holds across orgs (security-tenancy) | `security-tenancy.test.ts` loads every service and expects 404 for a rid from another organization | pass |
| sec-09 | Admin-only paths refuse non-admins | `auth.test.ts` | pass |
| sec-10 | One `authorize` function decides every resource access from organization, markings and project roles (security-tenancy) | `security-tenancy.test.ts` "authorize" block, design in `docs/guides/security-model.md` | pass |
| sec-11 | An organization member without a role is refused on every service when `FOSSANTIR_ENFORCE_AUTHZ=1` (security-tenancy) | `security-tenancy.test.ts` expects 403 from every service | pass |
| sec-12 | The query executor and sql-server check read access on every dataset a query touches (security-tenancy) | `security-tenancy.test.ts` "sql-server" block | pass |
| sec-13 | Row and column policies apply to SQL and previews, and raw downloads and exports refuse when a policy applies (security-tenancy) | `security-tenancy.test.ts` masks a column through SQL and expects 403 from export and data-proxy csv | pass |
| sec-14 | POST operations that write require write access, classified from the client's Conjure operation names in `server/lib/post-writes.json` (security-tenancy) | `security-tenancy.test.ts` "classified write operations" sends a viewer to one write operation on each of 31 services, plus the explicit catalog, compass, build2, data-proxy and actions checks | pass |
| sec-15 | JSON responses drop entries and map keys for resources the caller cannot see (security-tenancy) | `security-tenancy.test.ts` "response filtering" | pass |
| sec-16 | Connections, credentials and marketplace installations belong to the creating organization (security-tenancy) | `security-tenancy.test.ts` "owned records" | pass |
| sec-17 | Audit entries record the caller's and the resource's organization, and organization admins read only their own (security-tenancy) | `security-tenancy.test.ts` "audit" | pass |
| sec-18 | Admins can create organizations and edit their members in the Access app (security-tenancy) | `scripts/security/organizations-ui.pw.mjs` drives the Organizations tab in chromium | pass |

## Load test result

`bun scripts/loadtest.ts` against a local server, 50 concurrent connections for 10 seconds over `/healthz`, `/readyz`, `/multipass/api/users/current` and `/fossantir/api/health` with the read and public rate limits raised: 48,985 requests, 4,891 rps, p50 8.7 ms, p95 21.2 ms, p99 33.1 ms, 0 errors. The script fails when p99 is over 250 ms, any request errors, or throughput is under 1000 rps. With default limits an authenticated user is capped at 6000 reads per minute (`FOSSANTIR_RATE_LIMIT_READ_RPM`), so a single-user load test needs that raised. `loadtest.test.ts` runs a 3 second pass in CI.

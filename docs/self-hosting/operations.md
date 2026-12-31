# Operations

Probes, metrics, logs, limits, backups and shutdown for a running instance. The pass or fail state of each item is in `docs/reference/readiness.md`.

## Probes and metrics

- `GET /healthz` returns 200 while the process is up. It is public.
- `GET /readyz` returns 200 only when the database answers, the last store flush committed and the server is not draining. Otherwise 503 with the failing check. It is public.
- `GET /metrics` serves Prometheus text. It accepts an admin session or `Authorization: Bearer $FOSSANTIR_METRICS_TOKEN` (16 characters or more).

## Logs and request ids

Every response carries `x-request-id`. A valid inbound id (8 to 64 of `A-Za-z0-9._-`) is reused. With `FOSSANTIR_LOG_FORMAT=json`, the default when `NODE_ENV=production`, each request is one JSON line with the id, method, path without the query string, status, duration and client ip. Static asset successes are not logged.

## Limits

- `FOSSANTIR_RATE_LIMIT_PUBLIC_RPM` (1200 per ip) covers `/login`, the probes and the logo.
- `FOSSANTIR_RATE_LIMIT_READ_RPM` (6000 per user) covers authenticated GET and HEAD, static assets excluded.
- The existing `pgWrite` bucket covers state-changing requests.
- `FOSSANTIR_MAX_JSON_BODY_BYTES` (8 MiB) caps JSON, text and form bodies, with or without a content length. `FOSSANTIR_MAX_UPLOAD_BYTES` (32 MiB) caps everything else.
- Cookie-authenticated writes and websocket upgrades from another origin get a 403. Bearer requests are not checked.

## Database

Pool settings: `FOSSANTIR_PG_MAX` (8), `FOSSANTIR_PG_IDLE_TIMEOUT` (30 s), `FOSSANTIR_PG_CONNECT_TIMEOUT` (10 s), `FOSSANTIR_PG_MAX_LIFETIME` (1800 s).

Migrations in `server/db/migrations` are applied in order, each in its own transaction under an advisory lock. Each applied file stores a sha256, and an edited file stops the boot. Add a new migration instead of changing an applied one.

Multi-row writes use `transaction(async () => { ... })` from `server/db`. Plain `pg` calls inside the callback join the same transaction, and nested calls join the outer one.

When the database is down, request paths answer 503 with `retry-after: 2` and `/readyz` fails.

## Backup and restore

```
bash scripts/backup.sh /srv/backups
FOSSANTIR_PG=postgres://.../fresh FOSSANTIR_DATA_DIR=/srv/data FORCE=0 bash scripts/restore.sh /srv/backups/fossantir-<stamp>
```

The backup holds `db.dump`, `data.tar.gz` and `SHA256SUMS`. Restore checks the sums, refuses a database that already has tables unless `FORCE=1`, and extracts the data directory.

## Shutdown and config

SIGTERM and SIGINT turn `/readyz` to 503, stop accepting connections, wait up to `FOSSANTIR_SHUTDOWN_GRACE_MS` (15000) for in-flight requests, flush the store, close the pool and exit 0. Bad configuration exits 1 at boot with every problem listed.

## Load test

`LOAD_ORIGIN=http://localhost:5173 LOAD_COOKIE='FOSSANTIR_SESSION=...' bun scripts/loadtest.ts` fails when p99 is over `LOAD_MAX_P99_MS` (250), any request errors, or throughput is under `LOAD_MIN_RPS` (1000).

## Tests

`bun run test` runs every `*.test.ts` under `server/test` and `server/services` in its own `bun test` process, `TEST_JOBS` at a time (default half the cores). `server/test/setup.ts` gives each process its own postgres database, data directory and sqlite state, and the runner names every database with a per-run `TEST_DB_PREFIX` and drops all of them once at the end, because parallel `drop database` calls force checkpoints and slow postgres down. Set `FOSSANTIR_PG_BASE` to the postgres server to use. `TEST_REPORT=path.json` writes per-file results and `TEST_RETRIES` retries a failing file. `bun run test:serial` is the old single process run, where files share module state. Tests that stop postgres start their own private instance with `initdb` and never touch the shared one.

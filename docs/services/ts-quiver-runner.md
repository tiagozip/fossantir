# quiver time series job runner

`server/services/quiver.ts` now runs time series analyses as jobs, under the existing `/quiver/api` prefix. Analysis state, artifacts and the merge handling are untouched.

## routes

- `POST /quiver/api/time-series/v1/jobs` with `{ graph, fromMs, toMs, limit?, resultLimit? }` returns `{ jobId, status: "PENDING" }`. A bad graph shape or an empty range returns 400.
- `GET /quiver/api/time-series/v1/jobs/:id` returns the status (`PENDING`, `RUNNING`, `SUCCEEDED`, `FAILED`) and, for failures, `error: { errorName, message }`.
- `GET /quiver/api/time-series/v1/jobs/:id/result` returns 200 with the result, 202 while running and 409 with the error if the job failed.

These route names are ours. The client calls `computeTimeSeriesData` and the `execute*SeriesBatch` methods on the hub computation service, which `codex-hub.ts` already serves.

## graph

The graph is a tree of codex-compute `Node`s (`identifier.id`, `parameterizedConfig`, `children`). Nodes the runner owns:

- `read-series` with `seriesId`
- `rolling` with `windowMs` and `aggregate` (mean, sum, min, max, count), trailing window over `(t - windowMs, t]`
- `resample` with `intervalMs` and `aggregate` (also first, last), buckets aligned to the epoch
- `arithmetic` with `op` (add, subtract, multiply, divide) and either `operand` or a second child, joined on exact timestamps
- `threshold` with `value` and `comparison` (gt, gte, lt, lte), emits 1 or 0
- `derivative` with `perMs` (default 1000), per second rate

`statistics` and `time-extent` go through `summarize` from `codex-compute.ts` and return `{ kind: "summary", summary }`. The range defaults to the request range. Any other node id is passed to `evaluate` with its children materialized as point sets, so `point-set`, `unit-conversion` and `timeseries` work and unknown ids fail the job with `HubComputationService:UnsupportedComputation`. `dsl-formula` fails until a formula compiler is injected.

Series results are `{ kind: "series", count, points }`, where `resultLimit` truncates `points` but not `count`.

## point source

Points come from `getPoints(seriesId, fromMs, toMs, limit?)` in `lib/ts-points.ts`, the postgres point store from [ts-point-store](../data/ts-point-store.md). `setQuiverPointSource` replaces it, which the tests use with an in-memory fake. Jobs live in memory and the newest 200 are kept.

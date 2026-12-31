# tiles-debug

`TilesDebugService` serves admin-only tile source diagnostics under `/ai-fde/api/debug` via `server/services/tiles-debug.ts`, backed by `server/services/tiles2.ts`, `appconfig-tiles2-mt-config` documents and the `tiles_debug_loads` Postgres table (`224_tiles_debug_loads.sql`).

## operations

- `GET /debug/source-config-check/{sourceId}` resolves a local, runtime or app-config tile source, reports `metadata.origin` (`LOCAL`, `RUNTIME_CONFIG` or `MT_APP_CONFIG`), and returns `{connectivity, upstreamFetch, contentCorrectness}` checks with optional `?path=` lookup.
- `GET /debug/inspect-slippy-tile-coordinate/{sourceId}` projects `lat`, `lon` and `z` to Web Mercator `{z, x, y}` coordinates and geographic bounds.
- `GET /debug/inspect-slippy-tile-lat-lon/{sourceId}/{z}/{x}/{y}` computes geographic `{bounds, center}` for a Web Mercator tile coordinate within the source's zoom bounds.
- `GET /debug/inspect-slippy-tile/{sourceId}/{z}/{x}/{y}` executes a tile load against `tiles2` or configured HTTP upstream, records status, byte size and duration in `tiles_debug_loads`, and returns tile metadata and SHA-256 digest.
- `GET /debug/parallel-stacks/json` and `GET /debug/parallel-stacks/graph` return active in-flight tile loads alongside recent persisted loads as JSON or DOT graph bytes (`application/octet-stream`).
- `GET /debug/source-metrics`, `GET /debug/source-metrics/{sourceId}` and `GET /debug/upstream/http/metrics` aggregate persisted request, failure, byte and latency metrics with `summaryOnly`, `slowerThanMs` and `failingOnly` filters.

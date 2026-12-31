# Geotime catalog debug

Admin-only routes under `/ai-fde/api/debug` for the persisted Geotime catalog: `integrations/bySchema`, `integrationRid/backresolve`, `integrations/gatekeeper-rids`, `integrations/safeName`, `integrations/remove-inactive-marking`, `delete/integration/force`, `delete/integration/peered` and `schema/delete`.

Lookups read `geotime_catalog`. Safe-name writes update the integration JSON. Removing inactive markings compares an integration's `markings` array with active markings in the multipass marking store and persists the pruned list. Peered deletion only deletes integrations flagged `peered`, while force deletion removes any integration after namespace write checks. Schema deletion is scoped by schema id and namespace.

Argument names beyond the paths are inferred; no captured bodies exist. Tests are in `server/test/geotime-catalog-debug-ops.test.ts`.

`PUT /debug/flink-jobs/resubmit` and `PUT /debug/migration/legacy-geotracker-feed-reaper/reset` remain unimplemented: see [geotime-debug.md](geotime-debug.md). There is no Flink job runtime or legacy feed reaper checkpoint to act on.

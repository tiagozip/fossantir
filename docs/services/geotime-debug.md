# Geotime debug

Twenty-two administrative operations under `/ai-fde/api/debug` inspect and mutate the persisted Geotime datasource registrations, their materialized observation indexes, schemas and spec history. They require an organization administrator.

Cache inspection and reprocessing read datasets through the query engine. Orphan cleanup and integration deletion remove registrations. Security and per-track access run the shared authorization evaluator. Active, locked and quarantine operations derive or update persisted configuration; feed editing is versioned in `geotime_spec_history`. Spec resolution reads the existing dataset schema store. Security metrics persist their latest report in postgres KV. Topic consumption reads an existing partitioned stream log rather than returning invented messages.

Tests: `server/test/geotime-debug.test.ts`. Client operation paths and arguments are bundle-derived; there are no captured Geotime responses, so response wrappers are local inferences.

`/debug/flink-jobs/resubmit` uses the local query-backed Geotime indexing engine in place of Flink. It selects registered datasources from the request's datasource or integration IDs, starts a new persisted job attempt, rebuilds each usable observation index, and records the new job ID, attempt count, state, observation count, submission time, and failure. An empty selector resubmits all registrations.

`/debug/migration/legacy-geotracker-feed-reaper/reset` persists a generation checkpoint in postgres KV. Each reset increments the generation and snapshots the datasource registrations that currently have feeds, providing a durable pending-work checkpoint without mutating feed configuration. There is no background legacy reaper in the local runtime; this endpoint resets its pending-work state only. Index rebuild jobs complete synchronously and are recorded as COMPLETED, not as running Flink processes.

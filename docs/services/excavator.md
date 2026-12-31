# ExcavatorService

Seven operations are served at `/ai-fde/api/excavator` and `/eddie/api/excavator`. The client explicitly requests `eddieApi`; the operation inventory previously assigned the unresolved calls to `aiFdeApi`, so both bases share one implementation.

- `GET /types` reads enabled migration types from PostgreSQL KV (`excavator/types`). Initial values are `MIGRATE_TO_FASTER` and `MIGRATE_MODEL`.
- `POST /create` accepts `{enrollmentRid, type, pipelines, metadata: {name}}` and persists a run, returning `{excavatorId}`. Migration type unions are `migrateToFaster` and `migrateModel`. Pipeline selector unions are `discreteSet: {pipelines}`, `projectsRun: {projects}`, and `entireEnrollmentRun: {}`. Selection uses existing Compass pipeline resources, traverses project ancestry and deduplicates explicit RIDs. Unknown enrollment, migration types, projects and pipeline RIDs return 400.
- `POST /all-runs` accepts `{enrollmentRid, pageSize, cursor}`, filters stored runs and returns `{excavators, nextCursor}`. Summaries contain name, type, creator, creation time, status and computed pipeline counts.
- `GET /{excavatorId}/status` reads a run and computes statistics from its actual pipeline entries.
- `POST /{excavatorId}/pipelines` pages its pipeline entries with `{pageSize, cursor}`, returning `{pipelines, nextCursor}`.
- `POST /{excavatorId}/pipeline-statuses` optionally filters by `pipelineRids`, returning `{pipelineStatuses: {rid: status}}`.
- `POST /cancel/{excavatorId}` persists cancellation for pending/in-progress runs and their unfinished entries, returning 204. Repeated cancellation is idempotent. Completed empty runs remain completed.

Runs use the existing PostgreSQL persistent-map helper (`excavator/runs`), with creator isolation for non-admin users. No new table is required. Status values use Conjure tagged unions such as `{type: "pending", pending: {}}` and `{type: "cancelled", cancelled: {}}`.

Request selectors, create/list envelopes and status union names come from the Pipeline Builder bundle. There are no captured Excavator responses; pipeline page/status-map and detail envelopes are inferred local semantics. This implements durable migration queue management, not a migration worker: nonempty runs remain pending until cancellation. Converting pipeline graphs and generating migration proposals are still needed before runs can progress to success. These operations do not claim that migration work has occurred.

`server/test/excavator.test.ts` checks PostgreSQL persistence, real pipeline selection, paging, status filtering, computed counts, cancellation, shared endpoint state, configurable type reads and creator isolation.

# magritte extract runner

extracts registered in `server/services/magritte-coordinator.ts` can now execute. the bundle has no client call for starting a run, so the routes below are fossantir's own, under the existing `/magritte-coordinator/api` prefix.

## routes

- `POST /extract-store/extract/{rid}/runner` creates or updates an extract and its runner config. body: `kind` (an id from `server/lib/connectors.ts`), `config`, optional `credentialId`, `mode` (`snapshot` or `append`), `cursorColumn`, `name`, `sourceRid`, `datasetRid`. the dataset rid defaults to `ri.foundry.main.dataset.<last segment of the extract rid>`.
- `GET /extract-store/extract/{rid}/runner` returns the config.
- `POST /extract-store/extract/{rid}/run` starts a run and returns it. `{"wait": true}` waits for it to finish. a second start while one is running returns the running one.
- `POST /extract-store/runs/{runId}/cancel` requests cancellation.
- `GET /extract-store/runs/{runId}` returns one run with its logs.
- `GET /extract-store/extract/{rid}/runs` returns the history without logs.
- `GET /extract-store/extract/{rid}/status` returns the latest run.

## run shape

`runId`, `extractRid`, `status` (`RUNNING`, `SUCCEEDED`, `FAILED`, `CANCELED`), `startedAt`, `finishedAt`, `rowCount`, `fileCount`, `transactionRid`, `cursor`, `error`, `logs`. runs and watermarks are stored in the `kv` table, and a run still `RUNNING` at startup is marked `FAILED`.

## behaviour

- the connector kind's `pull` reads the rows. secret config fields must be secret refs, and credential secrets are merged over the config.
- `snapshot` replaces the dataset content with a SNAPSHOT transaction. `append` writes an APPEND transaction with one new csv part file and merges new columns into the schema.
- incremental append keeps rows whose `cursorColumn` is greater than the stored watermark, compared as numbers when both sides are numeric. without a cursor column it skips the number of rows seen on earlier runs.
- a run with no new rows commits nothing.
- cancellation is checked after the pull and before the commit, so a canceled run never writes.

## not covered

connector kinds only expose `pull` returning rows, so file listing and per file watermarks are not implemented. `fileCount` is 1 per committed part file.

Magritte’s `/artifacts-drivers` API stores uploaded driver archives and lists their Maven coordinates per source, individually or in bulk. Deletion removes the archive and coordinate. Archives are not executed by these handlers.

AgentHealthService uses the existing Magritte agent registry. Both heartbeats update the saved last-seen timestamp; health and batch health age it against a configurable timeout. Banned agents reject heartbeats. Only the user who registered the agent, or an administrator, can report its heartbeat.

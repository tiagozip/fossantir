# code-checks

The operation extractor now explicitly binds `CodeChecksService` to `dataHealthApi`. The r17 traced regression also registers a definition without a version ID and retrieves its generated version from PostgreSQL. All four assigned operations are live and verified.

`server/services/code-checks.ts`, prefix `/data-health/api` (`dataHealthApi` in `endpoints.json`). implements the Conjure `CodeChecksService` operations that register and retrieve code check definitions and registrations by `versionId`.

## storage

each registered check definition persists to the `kv` table under `("code-checks", "definition:<versionId>")`.

## endpoints

| method | path | handler |
| --- | --- | --- |
| POST | `/code-checks` | `registerCodeCheckDefinitions` |
| GET | `/code-checks/{versionId}` | `getCodeCheckDefinitions` |
| POST | `/code-checks/batch/definitions` | `getBatchCodeCheckDefinitions` |
| POST | `/code-checks/batch/registrations` | `getDetailedCodeChecksRegistrations` |

## shapes

`POST /code-checks` accepts a single definition object, an array of definitions, or `{ definitions: [...] }`, rejects requests without a nonempty definition object, ensures each entry has a `versionId`, stores it in `kv`, and returns `{ definitions }` keyed by `versionId`. `GET /code-checks/{versionId}` returns the stored definition or 404 `CodeChecks:DefinitionNotFound`. the batch endpoints accept `{ versionIds }` or a string array and return `{ definitions }` or `{ registrations }` keyed by `versionId`. Both read all requested definitions in one PostgreSQL query; missing IDs are omitted and duplicates appear only once.

`server/test/code-checks.test.ts` additionally checks filtered registrations, duplicate and missing version IDs, empty batches and persisted replacement. Traced router calls show PostgreSQL work for all four operations; unresolved inventory labels do not mean these routes are missing. The r16 verification reads a replaced definition through both batch endpoints and verifies that replacing one version preserves the other version.

the code check results operations (`/code-checks/results/...`) live in `server/services/data-health.ts` and are documented in `checks-monitoring.md`; `server/test/checks-service.test.ts` covers publish, per-run reads, batch runs and per-job summaries.

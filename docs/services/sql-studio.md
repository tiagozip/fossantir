# sql-studio

All fourteen worksheet REST operations are verified through the router by `server/test/sql-worksheet-rest.test.ts`. The tests send serialized requests and check staging, branch history, bulk access and scratch ownership. The tracer records shared worksheet reads and Postgres writes under `foundrySqlServerApi`.

The r16 ops-065 pass re-verified all fourteen `SqlWorksheetService` operations under the tracer (each returns 2xx from a test with shared worksheet state, plus PostgreSQL writes for mutations). Branch lookup now uses own keys only, so a branch named after an object prototype key such as `constructor` gets its own persisted history instead of reading an inherited property. The unresolved/not handled inventory rows are stale: a fresh `extract.ts` run resolves the service to `foundrySqlServerApi`.

The ops-067 REST regression additionally checks private scratch ownership for reads, bulk resolution, staging and deletion, confirms cleared drafts in PostgreSQL, and ensures saving a scratch worksheet removes it from scratch listings without making it deletable through scratch cleanup. All fourteen assigned operations are exercised with the tracer.

The r14 ops-069 verification covers all fourteen assigned `SqlWorksheetService` operations and resolves `SqlWorksheetService` to `foundrySqlServerApi` in `scripts/operations/worksheet-staleness-endpoints.ts` (replacing the transitive `objectSetServiceApi` extraction). Traces show PostgreSQL writes for mutations and shared worksheet-state reads for retrieval operations. The REST regression test checks persisted commit and delete state in `sql-studio/worksheets` and verifies that feature-branch staging, commits, history, merge-base, bulk resolution and branch deletion remain isolated from the default scratch worksheet.

prefix `/foundry-sql-server/api/worksheets`, endpoint key `foundrySqlServerApi`.

## routes

- `POST /worksheets/create` creates a worksheet (scratch or Compass folder resource) and returns the created worksheet shape.
- `GET /worksheets/{worksheetRid}` returns the worksheet projection (`includeStaging`, `version`, `branchRid`).
- `PUT /worksheets/get/bulk` returns a map of worksheet RIDs to worksheet projections.
- `PUT /worksheets/resolve/bulk` returns a map of worksheet RIDs to resolved version records.
- `GET /worksheets/{worksheetRid}/history` returns reverse-chronological version history with `nextPageToken`.
- `POST /worksheets/{worksheetRid}/history/ref` returns version history up to a requested version/branch reference.
- `GET /worksheets/{worksheetRid}/merge-base` returns the common ancestor version for `version` and `baseVersion`.
- `PUT /worksheets/update` appends a committed version and/or renames the worksheet.
- `PUT /worksheets/staging/update` saves per-user branch-scoped staging content, enforcing `expectedVersionId` when supplied.
- `PUT /worksheets/staging/clear` clears the caller's staging draft on the target branch.
- `PUT /worksheets/staging/commit` commits the caller's staging content into a new version and clears the draft.
- `POST /worksheets/scratch/save` promotes a private scratch worksheet into a Compass folder resource.
- `GET /worksheets/scratch` lists the current user's scratch worksheets.
- `DELETE /worksheets/scratch/bulk` deletes the caller's scratch worksheets by `worksheetRids`.

## state

worksheets are persisted in postgres kv (`sql-studio/worksheets`) and mirrored into Compass resources when saved to a folder.

The SqlWorksheetService REST routes under `/foundry-sql-server/api/worksheets` are covered with their full `/worksheets/...` paths in `server/test/sql-worksheet-rest.test.ts`.

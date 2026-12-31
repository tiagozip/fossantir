# quiver service

StateService draft writes and translated draft writes now await the existing PostgreSQL kv writer. Both state read operations read the persisted value. UserConfigurationService keys settings by the current user and configuration type, awaits writes, and reads PostgreSQL. `server/test/quiver-state-operations.test.ts` verifies immutable drafts, translated revisions, independent configuration types and overwrites; all six operations trace PostgreSQL work. No captured Quiver response is available; shapes follow the bundle StateService and UserConfigurationService contracts.

ported the missing changes from `todo/r3-re-port-quiver` while retaining main's query-engine range filtering, ontology pagination and sorting, and Vertex GraphQL renaming. the completed re-port item was already absent from `docs/todo.md`.

`POST /quiver/api/artifacts/v1` returns `{ id }`. `POST /artifacts/v1/{artifactRid}/publish` returns `{ version }`, and `PUT /artifacts/v1/{artifactRid}/version/{version}/metadata` stores `analysisVersion`. headers and published values persist with analyses in PostgreSQL kv namespace `quiver`, key `data`; startup restores their Compass resources. bundle `c6f01f193e885f3d880631aadef9492884f440ffae2cf3cc2b73a7574bb9de21.js` declares these routes.

draft and analysis state reads return complete state values with revision numbers. translated state reads wrap them in `{ stateValue }`; translated state saves persist a draft derived from the requested state without replacing the saved analysis revision. GraphQL analysis renaming uses the same persisted-name helper as Compass. the Quiver model-selector query uses its own hash-specific definition. collaborative session refreshes return the active local users for an analysis. ontology search supports property display-name clauses and the `datasourcesV2` alias.

headless Playwright on port 5703 reproduced artifact creation returning `{}` before the port. after the port, the client created a dashboard, published version 1, read the published value, and wrote analysis-version metadata without console errors. the test suite also verifies artifact persistence in a fresh process. see [the app note](../apps/quiver.md) for chart contracts and remaining limits.

orders status and UTC daily charts saved and reopened with 24 orders and zero console errors on port 5703. dashboard publication also completed without console errors. repeated use of the same analysis name correctly returns 400 from the name endpoint. browser reports are in `/tmp/quiver-r4` and `/tmp/quiver-r4-final.log`.

`bun test server/test` passed all 358 tests. `npx biome lint` passed for every changed TypeScript file; Markdown files are outside its configured file types.

## capability verification

`server/test/quiver.test.ts` covers daily UTC aggregation and status counts over the seeded orders, then publication of two dashboard revisions associated with a saved analysis. It checks version history, immutable first-version contents, PostgreSQL persistence and restoration of the latest value and analysis metadata in a fresh process. The normal service import lets the operation tracer wrap these calls: aggregation, creation, publication and metadata updates report PostgreSQL work; version reads report shared service state. Both capability-linked test names remain unchanged.

## analysis operations

`POST /quiver/api/analysis/v1/{create,create-autosaved,update/{rid},access/{rid},session/{rid},analysisHistory/{rid},getTranslatedAnalysis/{rid}}` and `GET /analysis/v1/state/{rid}` run against the persisted revision list. Reads return the newest revision, and `access` reports WRITE only when the current user holds `compass:edit` on the analysis.

The Insight analysis service (`POST /hubble-server/api/insight/analysis/{create,get,update}`, keyed by `versionedObjectSetRid`) stores the analysis body in kv namespace `hubble:analyses`. Create rejects an existing key, update and get answer `Insight:AnalysisNotFound` for an unknown one. Covered by `server/test/analysis-operations.test.ts`.

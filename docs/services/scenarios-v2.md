# ScenariosV2Service

`POST /opus-server/api/scenarios/v2/scenario/save` upserts the supplied scenario by rid in the Vertex store. Applying a saved scenario creates a separate readable fork with its object property and series overrides. An unknown scenario cannot be applied.

## VersionedScenarioService

The five versioned routes share the existing Vertex SQLite scenario store. `POST /scenarios/v2/versioned` and `/scenarios/v2/versioned/temporary` create independent immutable scenario revisions and return `{versionedScenarioRid, scenarioRid}`. `GET /scenario/v2/versioned/{versionedScenarioRid}` returns `{versionedScenario}` with the latest revision pointer. Posting to that path appends a revision; `/scenarios/v2/versioned/temporary/save` promotes the pointer and saves its name and parent without replacing historical revisions.

`server/test/versioned-scenario.test.ts` exercises these routes through the router, reads both old and new actions, verifies promotion retains the existing revision, and checks 404/400 responses on unknown or malformed scenario saves. Tracing records SQLite reads and writes for all five operations. The r15 isolated-store rerun confirms `state: ["sqlite"]` on all five successful routes. Promotion tests assert that the revision stays unchanged, parent metadata survives a later rename, and updating a temporary scenario never changes a separate saved scenario.

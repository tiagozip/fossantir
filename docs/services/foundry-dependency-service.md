# foundry dependency service

the prefix is `/foundry-dependency-service/api`. the same handler also accepts the legacy `/provenance/api/dependencies/*` base used by older bundle clients. all six FoundryDependencyService PUT contracts under `/dependencies` are covered: get-dependencies, batch-get-dependencies, get-tagged-dependents-all-versions, batch-get-tagged-dependents-all-versions, get-tagged-dependents-at-dependency-version, and batch-get-tagged-dependents-at-dependency-version.

the client reads dependents and nextPageToken for tagged dependents and sends a tagged dependencyRid union (`{type:"objectType",objectType:rid}`; property types use `{objectTypeRid,propertyRid}`). unknown resource rids return FoundryDependencyService:ResourceNotFound with status 404; rids that only appear in a stored edge count as known.

## graph

the answer is the union of derived edges and explicit edges (`server/lib/dependency-graph.ts`).

derived edges, recomputed on every request:

- object type to its backing dataset
- link type to both object types
- action type (`create-`, `modify-`, `delete-<object>`) to its object type and parameter properties
- workshop module to the object types, link types and action types in `metadata.ontologyEntitiesUsed`
- quiver artifact to any object type, link type or action type its stored provenance mentions

explicit edges are written through `POST /provenance/api/provenance/dependencies/register` and `/batch/dependencies/register` (body `{resourceId, dependencies:[{resourceId, dependencyVersion?}]}`). a register call replaces all explicit edges of that dependent, an empty list clears them. edges persist in kv `fossantir/dependency-graph`. this write contract is local, since no write contract was found in the client. `GET /provenance/api/provenance/dependencies/{id}` and `POST .../batch/dependencies` read explicit edges back.

`get-dependencies` takes `dependentSearchType.dependentAtTag.rid` and filters by `dependencyType`; it returns `{dependencies:[{type,[type]:rid}], nextPageToken}`. the tagged dependents routes take `dependencyRid` (or `dependency` for the at-version variant) and filter by `dependentTypes`; they return `{dependents:[{dependent:{type:"dependent",dependent:{type,[type]:{rid}}}}], nextPageToken}`. batch routes take `{requests}` and return `{responses}` in order (inferred envelope). At-version calls accept the client's semantic and semver-range version unions and match them against persisted `dependencyVersion` values; derived edges remain unversioned. the legacy `/provenance/api/dependencies/*` base, which the ontology manager really calls, is forwarded from the provenance service.

## verification

`server/test/foundry-dependency-service.test.ts`, `server/test/dependency-batch-operations.test.ts`, and `server/test/dependency-version-operations.test.ts` cover derived dependents, type filtering, property dependents, register then read back and clear, all three batch routes, the legacy base and unknown rid 404. headless chromium on `/workspace/ontology/object-type/flights/overview` sends both tagged dependents calls (`LATEST_SAVED` and `LATEST_PUBLISHED`) to the real handler with 200 and no dependency stub or 404.

while checking this, `/workspace/ontology/object-type/<id>` failed with "Loading additional ontology entities failed" because generated action types had no `actionTypeLevelValidation.rules` and no per-parameter `parameterValidations`. `server/services/objects-writeback.ts` now emits both, and the page loads.

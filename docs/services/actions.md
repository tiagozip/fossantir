# actions

`actionsApi` uses `/actions/api`. the client declares `ActionsService`, `ActionTypesService`, `ActionLogService`, `ScenarioService`, and `OntologyScenariosService`.

the existing `objects-writeback.ts` also uses this prefix and implements dataset-backed action types and execution. this service calls that handler first so router file order cannot replace its behavior with empty defaults. the routes below describe fallback behavior only when that handler returns nothing. its current catalog, feature, status, execution, and modification responses take precedence.

## covered routes

- POST `/actions/types/load`, `/actions/types/loadFromOntology`, `/actions/types/load/versioned`, and `/actions/types/load/all` with optional ontology and version path segments read the runtime action registry and custom ontology definitions. Filtering, paging and branch views use the existing action implementation.
- PUT `/actions/types/load/enriched/metadata` returns metadata for requested action types.
- POST `/actions/log/object/batch` returns `{values: [], nextPageToken: null}`.
- POST `/actions/features` returns `{supportedFeatures: []}`.
- POST `/actions/scenarios` and `/scenarios/create-scenario` create a scenario in postgres. the former returns its metadata; the latter returns `{scenarioRid}`.
- GET `/actions/scenarios/{scenarioRid}` reads that metadata and derives the scenario's edits from its applied actions without rewriting the scenario row. GET `/actions/scenarios/{scenarioRid}/actions` returns persisted action records applied with `maybeScenarioRid` or `scenarioRid`.
- POST `/actions/scenarios/{scenarioRid}/rebase` records `rebasedAt`, keeps the tracked edits and returns the scenario. POST `/actions/scenarios/{scenarioRid}/attemptMerge` records `mergedAt` and marks the scenario `MERGED`.
- POST `/scenarios/get-scenario-edited-entity-types` returns `{type: "objectTypeRid", objectTypeRid}` entries for the object types edited by scenario actions. get-scenario-edited-entities takes one of those as `entityTypeRid` and returns `{data: {type: "objectRids", objectRids}, nextPageToken}`. get-scenario-edits returns `addObject`, `modifyObject` and `deleteObject` edits with typed values. the entity-changes route returns the tracked object keys and before/after rows. conflicting-objects returns an empty page because conflict detection is not implemented.
- action apply, validation, revert, edits and status delegate to `objects-writeback.ts`, which executes dataset-backed action types and persists action records. `POST /actions/getStagingMediaSet` with `{actionTypeRid, branchRid}` answers 404 `Actions:ActionStagingMediaSetDoesNotExist`, because no local action type has a staging media set. the client reads `{mediaSetRid, writeToken}` from a successful answer and uploads there. on an error outside a branch it uploads to the media set behind the edited property instead, so a 200 with null fields broke that upload. a request without an action type still gets the null fields.
- GET `/scenarios/{scenarioRid}/version` returns a local version descriptor with the tracked action rids. GET or POST `/scenarios/{scenarioRid}/runs` returns a run page derived from those action rids. GET `/actions/runs/{actionRid}` returns a succeeded local run for a known action. POST `/actions/runs` returns an empty page.
- POST `/actions/types/modify` persists action-only ontology changes through `modifyOntology` and returns created action type RIDs and the new ontology version.

unknown scenario rids return 404. scenario creation uses the shared store's user and checks a supplied owning resource against `byRid`. scenarios and action records are loaded from postgres on module start. unknown methods and routes fall through.

## contract evidence and limits

`dfdd79d2b756a9c237a6d73764c186e1c962202b405ffa375cd6a3bc1c98b49a.js` contains the action and action-type bridge contracts. consumers index `loadActionTypes().actionTypes[rid]`; the log widget reads `values` and `nextPageToken`. `0f822634bdc72ed81deb4650cad97ef3fbd831d97c0aa2f1f423b4cc470c0c0a.js` contains the scenario bridge paths and scenario status constants. scenario consumers read `getScenarioEditedEntityTypes().entityTypeRids`.

no actions API response captures exist. scenario metadata, feature flags, enriched metadata, version and run responses, and ancillary empty scenario responses are local defaults. media staging and historical master action definitions remain unsupported.

`server/test/actions-scenarios.test.ts` covers scenario action tracking, edited entities, rebase, merge, staging-media fallback, run fallback and a subprocess reload that proves scenarios and action records survive a module restart.

The table-edit feature lookup resolves requested action types and advertises the same 1,000-row limit enforced by batch apply. Tests apply real edits through both table routes and async apply, then read the edit records, completion status, and revert eligibility.

`POST /scenarios/resolve-scenario-forks` loads the requested scenario RIDs in one PostgreSQL query and returns a `forks` map with each scenario's recorded action RIDs and edited object type RIDs. It accepts `scenarioRids` or the legacy singular `scenarioRid`, deduplicates RIDs, rejects malformed entries, and returns `OntologyScenariosService:ScenarioNotFound` if any are missing. The response shape is inferred from the bundle; there is no captured body. `server/test/ontology-scenarios-service.test.ts` verifies the result after real action edits and after evicting scenarios from memory.

Conflicts are later external edits to the same object and are cleared by rebase; this simplified model does not isolate scenario writes from the base dataset.
The Conjure action-type routes read the runtime registry, support paged ontology listings and active branch views, and apply action-only changes through the existing ontology change store. Version-specific lookup omits unavailable definitions; historical master definitions are not retained. A targeted probe and traced contract run verified all eight `ActionTypesService` operations on `ontologyMetadataApi`; the older unresolved rows in the generated inventory do not reflect these results.

The generated client actually resolves `ActionTypesService` to `ontologyMetadataApi`. `server/services/ontology-action-types.ts` mounts `/ontology-metadata/api/actions` and delegates all eight operations to the existing actions service, without a second registry. `server/test/action-types.test.ts` exercises creation, persisted readback, filtering, paging, version selection, enriched metadata and deletion on this client base. Traced calls record PostgreSQL writes for modify and shared registry memory for reads. The test dispatches through the router on the client base, not just the service delegate. Client batch loaders send `actionTypes: [{rid, version}]` for versioned reads and `actionTypes: [{actionTypeRid, ontologyRid}]` for ontology reads; these return positional arrays with nulls for missing or mismatched definitions, as required by the SDK batcher. Legacy `actionTypeRids` requests retain their RID-keyed map response. The contract test also follows the pagination cursor to exhaustion and verifies that an action definition update is visible at the new ontology version. Explicit empty RID filters return no results for load and enriched metadata. Unknown ontology/version listings return `ActionTypesService:OntologyVersionNotFound`. Load requests that specify `ontologyBranchRid` read the active branch, including enriched metadata. When both branch and version are supplied, they must match. The contract test verifies that a draft metadata edit appears on its branch and leaves the mainline definition unchanged.

`load/all/{ontologyRid}/{ontologyVersion}` takes `pageSizeLimit` and returns `actionTypes` as a list, because the client reads its length. The unversioned listings return a map.

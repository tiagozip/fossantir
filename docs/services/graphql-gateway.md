# graphql-gateway

service key `graphqlGatewayApi`, base `https://.../graphql-gateway/api`, prefix `/graphql-gateway/api`. file: `server/services/graphql-gateway.ts`.

the gateway multiplexes graphql over one http call. the client batches several queries and posts them to `/graphql-gateway/api/bulk`; the server streams one server-sent-event line per query back, keyed by the query's position in the batch.

## endpoints covered

- `POST /graphql-gateway/api/bulk` — the batch endpoint. the only one implemented; every other path under the prefix falls through.

## request envelope

derived from the client bundle (the apollo batch link that builds the post body):

```json
{
  "operations": { "<hash>": "<printed graphql query string>", "...": "..." },
  "requests": [
    { "hash": "<hash>", "name": "<operationName>", "variables": { } }
  ]
}
```

`operations` is a hash -> query-string map, deduped. `requests` is the ordered list of queries in the batch; each points at its query by `hash`. in persisted-query mode (`sendHashesOnly`) `operations` can be absent and only hashes are sent, in which case there is no query to resolve and the handler returns an empty `Query` for that slot.

## response envelope

a stream of sse messages, one per request, no space after the colon, two newlines between and after:

```
data:{"data":{"__typename":"Query", ...fields},"extensions":{"requestIndex":0}}\n\n
data:{"data":{"__typename":"Query", ...fields},"extensions":{"requestIndex":1}}\n\n
```

`requestIndex` is the index into the `requests` array; the client's `onmessage` reads it to route each line back to the waiting query (`t[requestIndex]`). content-type is `text/event-stream`. the captured bodies under `server/captured/graphql-gateway/api/bulk__*.body` use the same `data:...\n\n` framing (served there as json, which the client also parses since its `onopen` is overridden).

## how the handler resolves

the handler parses the printed query string for each request and walks its top-level selection set (brace, paren and directive aware, alias and fragment-spread tolerant). for every top-level field it emits:

- store-backed data where it exists: `me` / `viewer` / `currentUser` (the one seeded user with org and enrollment), `organizations`, `resourceAggregation` (bucket counts computed from `resources` by service+type).
- a well-formed typed empty for the known foundry root fields: `notifications` -> `UserNotificationPage{values:[]}`, the `favorite*` lists `[]`, `recents` `[]`, `searchResources`/`searchResourcesV2` -> `ResourceSearchResultsPage{results:[],nextPageToken:null}`, `searchProjectPortfolios` -> `ProjectPortfolioPage`, `objectTypeGroups`/`objectTypesV2`/`objectTypeV2`, `currentUserPrivacySettingsV2`, `currentUserRosettaDocumentationMetadata`, `globalPermissions`, `workspaceApplication`, `currentApplication`, `allOntologies`, `tagCategories`, `communicationChannelCategories`.
- `null` for any field not in the resolver table, so the key is present and apollo does not report a missing field.

each object carries `__typename` and, where the real responses did, an `_id` (apollo's cache key), generated deterministically so cache writes are stable across a session.

## cost of a query

one bulk call can ask for hundreds of resources, and the resolver runs on the server's only javascript thread, so repeated work here stalls every other request.

- `server/lib/gql-synth.ts` parses each document and each static fragment once. for every selection set it keeps the flattened fields, the merged fields and a template of the empty object. do not mutate a `Field` or the arrays and maps these helpers return.
- synthetic `_id`s are numbered in the order objects are visited. an object that is skipped still has to reserve its ids with `skipSynthesizedField`, or every later id in the response changes.
- `lazyFields` in `server/lib/lazy-fields.ts` defines fields that are built on first read. `resourceMetadata`, `user` and the role sets use it for their nested objects. spreading one of these objects builds all of its fields, so override a field with `Object.assign(resourceMetadata(resource), { ... })`.

## notes

- `server/index.ts` matches captured bodies by pathname only (it strips the `__<hash>` suffix), so `/graphql-gateway/api/bulk` always returns a captured body regardless of query string. the live handler is the fallback that produces the same envelope for any bulk request the corpus did not capture; it was verified by replaying a captured-shaped batch against the module directly.
- real foundry field semantics are only partly known; shapes were matched against the captured response bodies and the client's top-level selections. where a nested selection is deeper than the seeded data, the screen still gets a well-formed empty rather than a malformed object.

## persisted queries by hash

Several clients ship different queries under the same operation name, for example two `ObjectTypePreviewQuery` versions, one taking `$id` and one taking `$objectTypeRid`. A name-keyed lookup picks the wrong one, the client gets nulls back and refetches forever. `server/data/persisted-query-hashes.json` maps each query hash to its text and is checked before the name manifest. Rebuild it with `bun scripts/polish/persisted-query-hashes.ts` after unpacking bundles.

## Vertex investigation

headless Playwright reproduced the Vertex home failure on port 5302. bundle `57441bed`, line 449, expects `resourceAggregation.types` to be an array of `{ count, resourceType }`. the existing resolver already returns that shape. `LandingTabQuery` and `FavoritesQuickAccessResourceCardsQuery` are present in `server/data/vertex-queries.json` with resolved fragments, but were missed during persisted query hash resolution.

The persisted query handler now handles hash-only lookups natively by doing a prefix match when operation names are absent. This allows `LandingTabQuery` and other Vertex queries to be resolved correctly even when the client does not send their names.

## shared create and edit permissions

Compass exports `operationsFor` so GraphQL roles and decorated resources grant the same operations. the current user receives the role regardless of the resource creator. folders and projects include `compass:write-resource`, `compass:create-autosave`, `compass:create-project` and `compass:import-resource-to`. GraphQL role cache identifiers include the resource rid because project and folder operations differ.

bundle `acc5453c` defines `hasEdit` as the `compass:write-resource` operation. bundle `d0097799` maps a null `childNameValid` to message `283ec192abb0.permissionDenied`. the existing gateway name resolver already returns true for an available name and false for a duplicate. `SaveResourceDialogQuery` reads `permissions.canEditMetadata`; this remains true.

`bun test scripts/permissions/check.test.ts` checks all seeded folders and projects with another creator, compares Compass and GraphQL operations, checks effective roles for the current user, and preserves duplicate-name rejection. headless Playwright on port 5340 saved a map and a notepad before and after the change. map reopening still fails on missing CSS chunk 87806, notepad reopening fails with an iterator error, and Contour startup fails on `enabledBoards`. these pre-existing blockers remain in `docs/todo.md`; all three apps reopening without console errors is not verified.
Several clients ship different queries under the same operation name, for example two `ObjectTypePreviewQuery` versions, one taking `$id` and one taking `$objectTypeRid`. A name-keyed lookup picks the wrong one, the client gets nulls back and refetches forever. `server/data/persisted-query-hashes.json` maps each query hash to its text and is checked before the name manifest. the shared registry in `server/lib/persisted-queries.ts` starts with these checked-in maps. `fetchMissing` indexes each verified JavaScript chunk before returning it to the browser, so new hashes resolve during the same process without rebuilding the maps. names keep their first definition and hashes distinguish variants. the Python script remains available for rebuilding the checked-in maps after unpacking bundles. runtime additions stay in memory.

## admin resolver merge

`controlPanelResolvers` and `usageResolvers` now belong to the gateway resolver table. the separate bulk interceptor has been removed. admin fields keep the same path-and-argument-based synthesized cache ids, while mixed batches use the gateway's normal aliases, variables and request indexes.

verified with headless Playwright on port 5322 before and after the merge. `/workspace/control-panel` shows the enrollment list and `/workspace/resource-management` shows 737 compute-seconds, the default usage account and Demo Project. both pages have identical visible text and no new console errors. the top resources card was empty at the time of the merge; it now lists ranked resources (see below). the regression tests cover mixed batches, stable admin cache ids, and hash-only requests before and after indexing a chunk. no remote chunk fetch was performed.

## ontology manager startup queries

added query variants for BranchSelectTotalNumberOfOntologyBranchesQuery, RecentlyModifiedObjectTypesQueryOnDefault and SearchAllFunctionsQuery. the history query includes its local fragment definitions to avoid the shared manifest's fragment-name collisions. empty approval requests, branch history and function results let the main branch selector and zero function count render. the ontology startup check had no console errors in an authenticated Playwright context on port 5344. editing and the object-type picker are covered in the next section.

## ontology manager editing and object type icons

the manager edits through the REST `ontology-metadata` service, not the gateway. `POST /ontology/v2/modify` used to ignore `objectTypes`, so "Save to ontology" returned 200 and the description reverted on reload with the "1 edit" badge still showing. `server/lib/ontology-changes.ts` now stores `objectTypes.<id>.update.objectType` (display metadata, status and per-property display metadata/status) in the same kv record as links and actions, bumps the ontology version and records the object type in the diff. `ontology-metadata.ts` applies the stored edit in `buildObjectType` and `propertyType`, so `bulkLoadEntities` returns it.

the gateway reads the same edit. `ObjectTypeVersion` takes `displayName`, `pluralDisplayName`, `description` and `visibility` from `objectTypeDisplay()` and `objectTypeVisibility()`, which used to be the raw dataset name, and `iconV2` from `objectTypeIcon()`, which used to be a hardcoded `database` / `#2D72D2` for every type. the picker (`ObjectTypeSearchForPagedSelect`, `SelectedObjectTypeQuery`, `ObjectTypeSelectQuery`) now shows the per-type locator and colour (flights airplane, airports map-marker, tracked_assets locate, areas_of_interest circle, orders cube, events database) and edited names. the persisted fragments `ObjectTypeIcon` and `ObjectTypeIconFragment` had been merged with unrelated selections (`latest`, `objectType`) under `on BlueprintIcon`; they are back to `{ locator color }` as in the bundle.

proof: `server/test/ontology-manager-edit.test.ts` saves a display name, description, icon and a property name through `/ontology/v2/modify`, reloads them through `bulkLoadEntities` and reads the new name and icon from the gateway picker. in headless Chromium on `/workspace/ontology`, editing the Product description, Save, "Save to ontology…" and "Save changes" sent one `modify` call, cleared the "1 edit" badge and kept the new description after reload.

not covered:

- the **New** menu throws `ChunkLoadError` for chunk 75544 (`c21e83a39eb4d2fe4f8844ab42d57d51b9b5387a6c0c14a6455412936e3dcc21.js`), which is in no shard, so creating object types cannot be tried.
- saving Flight is blocked by the client's own validation: "API Name is not unique" on `origin` (the property and the link side `origin` share an api name in `server/db/seed.ts`) and "mapped to a column that no longer exists" on the derived `route` property.
- only update of existing object types is stored. object type create/delete, datasource edits, property add/remove and shared property, interface and type group changes in `modify` are still ignored.
- the branch mutations `CreateGlobalBranchMutation`, `UpdateBranchProtectionMode` and `DiscardOntologyBranchChangesMutation` return synthesized shapes (`rid: null`, `isGlobalBranchProtected: null`) and the `/ontology/branch/...` REST calls are stubs, so there is no branching.

## dataset query recovery

`server/services/dataset-queries.json` contains 22 dataset operations with their fragment dependencies recovered from local bundle definitions. the gateway selects these documents by operation name before the hash manifest. the manifest omitted fragments such as `SqlQueryPermissionFragment` and `ResourceMetadataBranches`, which caused undefined permission and branch objects in the client.

resource metadata now lists stored branches with `maybeDatasetIdAsName`. catalog dataset permissions provide `canRunSqlQuery` and `canDeleteBranches` under a stable identifier. preview, columns, and the history summary rendered in headless Chromium on port 5345. the final preview pass requested the header and SQL permission queries once each. the history tab was rechecked with 11 transactions on a dataset created through the data api: the initial page of 3 and the follow-up page of 20 render all rows, and `HistoryPageQuery` and the 5 item top refresh fire once every 10 seconds, which is the client's own `pollInterval` and `pollIntervalMs`, not a loop. the top refresh matches the first page by transaction rid, so no out of date banner appears. `server/test/dataset-history.test.ts` covers paging, polling stability and the committed filter. a build action was absent from the seeded flights dataset.


## pipeline sweep re-merge

the re-merge preserves main's notification overrides, persisted-query registry, Vertex overrides and newer resource metadata. headless Playwright on port 5500 renders the three-row flights preview and SQL console with no new console errors. the existing stream lookup 404 and comments WebSocket failure remain.

`bun test server/test` passes all 316 tests. `npx biome lint` exits successfully for all nine changed TypeScript, JavaScript and JSON files. its eight existing `noExplicitAny` warnings are in `server/lib/contour-routes.ts`.

## ontology links and discover

link types come from the `link_types` table through `linkTypeDefs`, the same list that object-set-service, ontology-metadata and advanced-search-around read. the gateway no longer carries its own link specs, so a link stored in Postgres appears in `linkTypes`, `ObjectLinkTypesQuery` and the search-around plan without a code change. the naming mapping is inverted against the metadata keys: the gateway side that points at the one-side object type uses `manyApiName` and `manyPluralDisplayName`, and the side that points at the many side uses `oneApiName`, `oneDisplayName` and `onePluralDisplayName`.

`tweet-author` (Profile one side, Tweet many side) is found through advanced-search-around `execute-query` with `linkDirection: REVERSE`. that service now builds its type list from registered object types as well as datasets, because the Twitter object types have ids that differ from their dataset names.

object types now report `visibility: PROMINENT`, matching ontology-metadata, and the `visibilities` filter compares against it. the Ontology Manager discover page loads six prominent cards through `ProminentObjectTypesQuery`.

`projectSettings.contactInformation.primaryContact.principal` returns the current user with a display name. the ontology object type page sorts these principals by `displayName.toLowerCase()`.

the server copy of `LinkTypeSideFragment` selects `otherSide.metadata`, because the object view link row reads `otherSide.metadata.apiName`. object lookups by rid for datasets without CSV files, such as the ClickHouse backed Twitter types, are loaded once per bulk request through `loadObjectRows` in object-set-service before the resolvers run.

`otherSide` on `LinkTypeSide` is resolved from the link definition and always carries `metadata`. queries that select only ids, such as `otherSide { objectTypeRid _id }`, used to drop `metadata`. the same side shares its `_id` across queries, so a narrow response can overwrite a wider one in the client cache. `projectSelection` now keeps `metadata` on every `LinkTypeSide` object. `server/test/link-side-metadata.test.ts` covers the response shape. checked in headless Chromium on port 6233: the object views for `airports.JFK`, `customers.1` and `orders.20` and the ontology pages for customers and airports returned 12 `otherSide` objects across 32 gateway responses, and every one carried `metadata.apiName`. clicking through linked objects from JFK produced no page or console errors. the bundles select `LinkTypeSideFragment` in several shapes, and the narrow ones (`otherSide { objectTypeV2 { ... } _id }`) are the ones that would have overwritten the wide shape. a second test in `server/test/link-side-metadata.test.ts` runs a narrow fragment next to a wide query and checks both return the same ids and `apiName` values. the original `apiName` crash never appeared on this build, before or after the change.

the `SplashTableQuery` persisted text (`server/data/persisted-query-hashes.json`) merges fragments without their type conditions, so `WalkthroughFragment` adds `name { locale value }` and `description { ... }` to every `ResourceMetadata`. `completeField` used to turn a scalar `name` into a synthesized object in that case, which contour and notepad recents rendered as React error 31. completeField now returns a scalar as is, and the notepad `resource` block carries a string `description`. verified on contour home after creating an analysis and on notepad home, with no React error.

## resource management top resources card

verified in the browser on `/workspace/resource-management`: the Top resources card lists tracked_assets (164 compute-seconds), orders, events, customers and airports. `top-resources` on the usage aggregator ranks the resources, `usage/granular` supplies the amounts and `ResourceNameQuery` resolves each name through the gateway. `server/test/top-resources-card.test.ts` checks the ranking and that every ranked rid resolves to its store name.

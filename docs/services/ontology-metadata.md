# ontology-metadata

## experimental approval branches

`POST /ontology/approvals/experimental/{ontologyRid}/createBranch`, `loadAllBranchesWithProposal`, and `POST /ontology/approvals/experimental/ontology/{ontologyRid}/modifyBranch` use the shared PostgreSQL-backed ontology branch store. They are available through both `/ontology-metadata/api` and the client's `/ai-fde/api` endpoint. Creation also creates and links an approval task; list returns active branches and modification persists display name, description, and datasource branch. Proposal responses expose those fields and derive affected entity lists from the branch diff. Unknown branch modification returns `OntologyBranch:NotFound` rather than a synthetic master branch.

`server/test/experimental-ontology-metadata-approvals.test.ts` creates, lists, modifies, reloads, and inspects persisted branch and task state through both endpoint bases. The operation tracer records PostgreSQL work for create and modify and shared branch-store memory for list.

service key `ontologyMetadataApi`, prefix `/ontology-metadata/api`. file `server/services/ontology-metadata.ts`.

this is the ontology the client loads at boot: object types, link types, property types, and the ontology record itself. most apps (object explorer, workshop, the compass previews) call `OntologyMetadataService` before they render anything, so without it they sit on "failed to load".

## the ontology we expose

one ontology, `ri.ontology.main.ontology.fossantir` (apiName `fossantir`), derived from the store datasets. every dataset in `server/lib/store.ts` becomes one object type, with a property type per schema field (`store.schemaOf`). so:

- object type `flights` (from the flights dataset): `flight_id`, `origin`, `dest`, `delay_min`. primary key `flight_id`, title property `origin`.
- object type `airports` (from the airports dataset): `code`, `city`, `lat`, `lon`. primary key `code`, title property `city`.

one link type, `flight-origin-airport`, a one-to-many from `airports` (one side) to `flights` (many side), mapping `airports.code` to `flights.origin`. the many-to-one side is named `origin`, the one-to-many side `flights`.

property types carry the conjure value-type wrapper (`{type:"string",string:{}}`, `{type:"integer",integer:{}}`, ...) mapped from the store field type, plus `displayMetadata`, `status` (`active`), and a nullability constraint for non-null fields. object types carry `displayMetadata` with a blueprint icon, `primaryKeys`, `titlePropertyTypeRid`, and `propertyTypes` keyed by property rid. rid scheme: `ri.ontology.main.object-type.<name>`, `ri.ontology.main.link-type.<name>`, `ri.ontology.main.property.<object>.<field>`.

entities load wrapped as `{ objectType | linkType, entityMetadata, datasources, redacted }`, matching foundry's `*LoadResponse` entry shape.

## search

`OntologyMetadataSearchService` supports object type text and clause filtering, inclusion and exclusion by rid, sorting and pagination. `objectTypes` also ranks a `semanticSearchQuery` with local hashing embeddings. The semantic status computes how many current object types have nonzero local embeddings; it does not report a remote index. `searchTitleInCombinedEntityType` searches current object types, interfaces, shared properties and type groups and returns paged `entities` tagged by type. Branch-scoped POST requests use the existing ontology branch view.

## endpoints covered

the conjure method table (service `OntologyMetadataService`) lives in the bundles as plain string literals, e.g. `bridge.call("OntologyMetadataService","loadAllOntologies","POST","/ontology/ontology/ontologies/load/all",...)`. paths implemented:

- `POST /ontology/ontology/ontologies/load/all` (loadAllOntologies): `{ ontologies: { <rid>: info } }`
- `POST /ontology/ontology/ontologies/load` (loadOntologyInformation): the ontology info record
- `POST /ontology/ontology/ontologies/load/bulk` (bulkLoadOntologyInformation): `{ ontologies }` filtered to requested rids
- `POST /ontology/ontology/bulkLoadEntities`, `.../bulkLoadEntitiesByDatasources`, `.../loadEntities`: resolve requested object/link types (or all when the request omits them) into wrapped entries
- `POST /ontology/ontology/load`: ontology info merged with entities
- `POST /ontology/ontology/load/all`, `.../load/allEntities` (loadAllOntology, loadAllOntologyEntities): ontology info + all entities
- `POST /ontology/ontology/load/loadAllObjectTypes` and `.../load/{ontologyRid}/{ontologyVersion}/loadAllObjectTypes`: paged list `{ objectTypes: [...], nextPageToken: null }`
- `POST /ontology/ontology/load/{ontologyRid}/summary`: entity counts
- `POST /ontology/ontology/getOntologyRidsForEntities`: maps every requested entity rid to our one ontology
- `POST /ontology/linkTypesForObjectTypes`, `.../load/datasources`: empty valid structures

## request resolution

`resolveEntities` reads `objectTypes` / `linkTypes` from the request body. a ref matches by rid, id or apiName, and accepts both bare strings and `{ identifier: { objectTypeRid | objectTypeApiName | ... } }` wrappers (the client sends both depending on the call site). an empty request returns the whole ontology, which is what the boot-time loaders send.

## shapes inferred, not captured

there is no captured body for this service in `server/captured/`, so the response shapes are reconstructed from the conjure method table and the type field names the client reads (`apiName`, `rid`, `displayMetadata`, `propertyTypes`, `primaryKeys`, `definition.oneToMany`, `nextPageToken`). where foundry's exact semantics were unclear, the choice was the backwards-compatible superset (extra fields, all-entities on empty requests).

## not covered

remaining gaps are formatting rule-set persistence, schema migration details, rich modification history and full branch proposal workflows. the sweep below adds feature configuration and selected editing-screen read endpoints.

## object view actions

`POST /ontology/ontology/actionTypesForObjectType` returns a paged `{actionTypes, nextPageToken}` list of the generated create, modify and delete actions for the requested object type. the plural endpoint returns the same associations keyed by object type rid plus `actionTypeRidsByObjectTypeRid`. the single-object consumer in `a2e358cbbf9adc81e8d421444628a6053f1638b1703954d1c2e508e5b3588035.js` concatenates paginated `actionTypes` and calls `.filter()` on the list.

verified with headless Playwright on port 5304 at `/workspace/object-view/ri.phonograph2-objects.main.object.airports.JFK`. before the fix, the response was `{actionTypes: {}}` and actions failed to load. after the fix, the More menu opens with export, copy and advanced entries, without new console errors. the existing editor-permissions and `useEventCallback` errors remain.
## object view Comments permissions

object-type entries returned by `bulkLoadEntities` include a dataset datasource with `datasetRid`, `branchId: "master"`, and a property-rid-to-column-name `propertyMapping`. the client requests an object type by id, converts its datasources to SDK objects, and checks `comments:read-comment` on the first datasource rid. an empty datasource list caused "Failed to load Comments permissions" before the permission service was called. the datasource references the same local dataset as the object type and does not grant writeback access.

verified by opening order 20 from an exploration in headless Playwright on port 5303. the Comments permission error no longer occurs.

## ontology manager sweep, 2026-11-13

headless Playwright used `chromium.launch()` against port 5344. the v2 ontology loader now supplies `currentSystemOntologyVersion`, external mappings, the permission model and admin configuration. organization settings supply `usage.usageEnabled`. the summary supplies `objectTypes.visibleObjectTypes` and `visibleEntities` for the other entity categories. ontology permissions and empty rule-set loading let the creation wizard open.

the contract is in bundle `1e9366f6613818bca0ac1233a3f47aff1efac3287edc7edbbf6a826da7e3e47b.js`. `switchToOntologyAndReloadMinimalOntology` reads `currentSystemOntologyVersion`, whereas the existing handler only supplied `currentOntologyVersion`. without it, saving stopped with "Cannot save ontology without an ontology version" before sending a request.

the object wizard can load the four flights columns, edit a property display name, choose a primary key and title, and create a local draft. the final browser check changed Origin to Departure airport and showed the four source column labels without the false permissions warnings. saving that draft reaches `POST /ontology/v2/modify?ontologyRid=...`, which remains unimplemented. its request contains objectTypes keyed by temporary id, create/update unions, objectTypeDatasources, objectTypeEntityMetadata and expectedOntologyVersion. the response must include createdObjectTypes and createdLinkTypes maps, createdActionTypes as an array, and mappings for shared properties, interfaces and groups. returning `{}` crashes `eQJ` at line 334, column 1676626. persistence, version advancement, diffs and reloading saved entities still need implementation. no saved object, link or action type was verified.

the link picker crashes when selecting flights because its GraphQL object type lacks `objectTypeIcon`. the action wizard reports "Primary keys not found in addObjectRule" after the same selection. see docs/todo.md for the remaining sweep work. `bun test server/services/ontology-metadata.test.ts` checks the loader and dataset contracts repaired here.

## merge verification on port 5473

ported `442a44e` while keeping the newer catalog transaction lookup, Compass decorations, GraphQL queries and object-view handlers. `scripts/ontology/verify.ts` uses `chromium.launch()` and blocks external requests. before the port, authenticated reloads showed the error page with `usageEnabled`, `totalNumberOfResults` and `values` exceptions. after the port, Ontology Manager renders Main, eight object types and zero functions without console errors. the discover page showed the first-object empty state at that point; it no longer does (see `docs/apps/ontology.md`). saving and the link/action wizard blockers above remain open. the merge task had no separate line in `docs/todo.md`; the unresolved sweep notes from the source branch are preserved alongside main's notes.

`bun test server/test` passed all 303 tests. the four ontology loading contract tests also passed, and `npx biome lint` passed on the changed TypeScript files. missing-bundle fetching was disabled, and no bundles or HAR files were changed.

## graph relation metadata

`POST /ontology/relationsForObjectTypes` accepts `partialObjectTypeVersions` keyed by object type id and returns `bidirectionalRelations` under each requested id. entries use the existing link definitions with `id`, `sourceObjectTypeId`, `targetObjectTypeId` and `definition: { type: "singleKey", singleKey: { primaryKeyObjectTypeId, foreignKeyPropertyId } }`. the foreign key is a property id, not a property rid. only links backed by existing object types and schema fields are returned.

the graph plugin's `Lo.initOntology` in `7e3bff43...js:340:134371` flattens this map. its edge selector reads `definition.singleKey` and matches the foreign-key values against loaded objects. the previous `{}` response threw in `Object.values`. browser verification on port 5518 rendered customer and order graphs with real linked objects and no console errors.

## saving link types and action types

`POST /ontology/v2/modify?ontologyRid=...` is implemented in `server/lib/ontology-changes.ts`. it handles `objectTypes`, `linkTypes`, `sharedPropertyTypes`, `interfaceTypes` and `typeGroups` create/update/delete maps keyed by client id or rid, plus `actionTypesToCreate`, `actionTypesToUpdate` and `actionTypesToDelete`. object types are written to `objectTypeDefs`; shared property types, interface types and type groups are stored in kv with the ontology version counter.

link types are written into `linkTypeDefs`, so Postgres `link_types` is the store and the graphql gateway, object-set-service and search around pick them up. the one-to-many request is flattened into `fromObjectType`, `fromKey`, `toObjectType` and `toKey`, and the two sides' api names, display names and plural names go into `metadata`. property ids in `oneSidePrimaryKeyToManySidePropertyMapping` are property ids, not rids. the link rid is `ri.ontology.main.link-type.<linkTypeId>`.

action types are stored in kv (`fossantir` / `ontology-changes`) together with the version counter and per-version diffs. the stored shape follows what `epS` in the ontology bundle reads: `metadata.parameters` entries keep `id` and `rid` but lose `validation`, which moves to `actionTypeLogic.validation.parameterValidations[id]`, and `actionTypeLevelValidation` becomes `{ rules, ordering }`. the notification, branch, scenario and isolation settings from the request are copied into `metadata`.

the response is `{ ontologyVersion, createdObjectTypes, createdLinkTypes, createdActionTypes, createdActionTypeRids, createdInterfaceTypes, createdSharedPropertyTypes, createdTypeGroups }`. the created maps translate client ids to rids, while `createdActionTypes` is an array of full definitions. the client reads each in a different place, and a missing key throws in `eQJ`.

every change that touches an entity advances the version to `ri.ontology.main.ontology-version.fossantir-<n>`, which `/ontology/v2/load` reports as `currentOntologyVersion`. `POST /ontology/v2/{ontologyRid}/diff` merges the stored per-version diffs between `baseOntologyVersion` and `newOntologyVersion` into the `affected*` maps with `CREATED`, `UPDATED` or `DELETED`, including object, interface, shared-property and type-group maps.

`bulkLoadEntities` and the other loaders return action types wrapped as `{ actionType, redacted: null }`, custom shared property types as `{ sharedPropertyType, ... }`, custom interfaces as `{ interfaceType, ... }` and custom groups as `{ typeGroup, ... }`. `searchActionTypes`, `searchLinkTypes`, `searchSharedPropertyTypes`, `searchInterfaceTypes`, `searchTypeGroups`, the summary counts and the gateway `actionType` and `actionTypeBranch` roots read from the live stores. a stored action whose first rule is an add, modify or delete object rule can be applied through `/actions/api/actions`, with the rule's `propertyValues` mapping parameter ids onto columns.

verified with headless Playwright against a local server: creating a link between flights and airports and a create flight action in the wizards, saving through the Save dialog, landing on both overview pages, and loading them again after a server restart. known gap: the console still logs `Primary keys not found in addObjectRule` while the action wizard is open.

## branch, search and metadata sweep

`OntologyBranchService` now has local handlers for loading the default branch, bulk loading branches, markings, create, validate, conflict, merge and discard routes. proposal/service-branch semantics are reduced to the main branch shape, but the endpoints no longer fall through to `{}`.

`OntologyMetadataSearchService` covers every `/ontology/search/v0/*` route present in the bundles: object type search, `objectTypes`, semantic-search status, action, link, shared property, interface, type group and combined-title search. object and link searches read the live ontology; custom shared properties, interfaces and groups read the kv entities written by `modify`.

`POST /ontology/linkTypesForObjectTypes` and V2 return actual link type arrays for each requested object type rid. `/ontology/getLinkMetadataForObjectTypes` returns an empty per-object metadata envelope instead of falling through. `/ontology/ontology/load/datasources` returns dataset datasources for object types plus stable empty link datasource maps.

`bun test server/services/ontology-metadata.test.ts` covers the branch loader, search endpoints, link type lookup, datasource load, object action associations and `modify` persistence for object, shared-property, interface and type-group entities. a headless Chromium check on port 6295 opened `/workspace/ontology`; Ontology Manager rendered the Main page without ontology-metadata stub lines. the only stub logged was the unrelated `POST /phonograph2/api/reindexJob/bulk/tables`.

## interfaces, shared properties, type groups and branches

`POST /ontology/v2/modify` and `/modify/dry-run` accept the client's flat shape: `objectTypes` and `linkTypes` unions plus `*ToCreate`, `*ToCreateInPackage`, `*ToCreateInProject`, `*ToUpdate` and `*ToDelete` maps for `sharedPropertyTypes`, `interfaceTypes`, `typeGroups` and `actionTypes`, and an optional `ontologyBranchRid`. the dry run previews changes without persisting them and detects duplicate object type api names. the older keyed-by-rid shape still works.

- shared property, interface and type group rids are `ri.ontology.main.shared-property.<id>`, `ri.ontology.main.interface.<id>` and `ri.ontology.main.type-group.<id>`. the client rid parser needs the segments `shared-property` and `interface`; `interface-type` is not recognised, so the interface list stays empty. interface property rids are `ri.ontology.main.interface-property.<id>.<key>`.
- interface `propertiesV3` is accepted as the client's array of `{ interfacePropertyTypeRidOrIdInRequest, interfacePropertyTypeModification }` and stored as a map keyed by interface property rid. loaders hydrate each entry with the full shared property, add `allPropertiesV2` and `allExtendsInterfaces` from `extendsInterfaces`, and fill the fields the client dereferences (`links`, `status`, `displayMetadata`, `typeClasses`, `dataConstraints`, `iconColors`).
- an object type's `implementsInterfaces2`, `typeGroups` and a property's `sharedPropertyTypeId` are stored as traits (`state.objectTraits`) and returned from `bulkLoadEntities`. `objectTypesForInterfaceTypes`, `objectTypesForSharedPropertyTypes`, `objectTypesForTypeGroups`, `entitiesForTypeGroups`, `actionTypesForInterfaceType(s)`, the paged `loadAll*` calls and `resolveOntologyRidsByApiNames` read them. The type-group, paged custom-entity and interface-action reads refresh the persisted branch store before resolving these relationships; `server/test/ontology-metadata-live.test.ts` creates a shared property, group and interface, attaches them to an object type, and asserts the returned relationships and lists. Traced calls now show a PostgreSQL read.
- branches live in `state.branches`. creating a branch records the base version, a modify with `ontologyBranchRid` is replayed on a snapshot, and merge replays the branch's requests onto main. `findConflicts` reports entities changed on both sides, `discardChanges` resets the branch, and `merge/dry-run` returns `failure.errors[].invalidEntities` on conflict. branch rids are `ri.ontology.main.branch.<uuid>`, branch versions `...ontology-version.fossantir-<base>-b<n>`. main is `ri.ontology.main.branch.fossantir-master`.
- Ontology Manager's discover counts and the Interfaces, Shared properties and Groups lists come from `graphql-gateway` (`InterfacesListQuery`, `SharedPropertyListQuery`, `TypeGroupsListQuery`, `InterfaceItemMetadataQuery`), which now read the same stores. rows then load through `bulkLoadEntities`.

covered by `server/test/ontology-interfaces-branches.test.ts`; a headless Chromium run on `/workspace/ontology` shows Interfaces 2, Shared properties 2 and Groups 2 with rows in each list.

not done: `Ontology.interfaces(filter)` (`LoadInterfaceRidsByFilterQuery`) in the gateway, interface links and interface-defined link constraints (`links` is always empty), and per-branch proposals beyond the merge flow.

`POST /experimental/getObjectDbs` returns `{ objectDbs: [] }`; the client reads it from the object type storage configuration.
not done: per-branch proposals beyond the merge flow.
## interface links and the interface filter
- interface `links` (link type constraints) are accepted as the client's modify entries `{ id: {rid|idInRequest}, metadata, cardinality, linkedEntityTypeRidOrIdInRequest: {objectType|interfaceType}, required }` and stored in the read shape `{ rid, metadata: {apiName, displayName, description}, cardinality, linkedEntityTypeId: {type: "objectType", objectType} | {type: "interfaceType", interfaceType}, required }`. the client maps `metadata`/`cardinality` to `outgoingLinkMetadata`/`outgoingCardinality` itself, so the server must not pre-rename them, or the Link type constraints panel crashes on `outgoingLinkMetadata.displayName`. new link rids are `ri.ontology.main.interface-link-type.<interface>.<apiName>`, and an `interfaceType` target in the same request resolves through its `idInRequest`. `allLinks` is the interface's own links plus those of every interface it extends.
- an object type's `implementsInterfaces2[].linksV2` (`[{ interfaceLinkTypeRidOrIdInRequest, linkTypes: [{ linkTypeRidOrId: {rid|id}, linkTypeSide }] }]`) is stored in the object traits and loaded as `linksV2: { [interfaceLinkRid]: [{ linkTypeRid, startingFromLinkTypeSide }] }`. this is the map the client reads into `linkTypeImplementations`. link type ids created in the same request resolve to their new rids.
- `object-set-service` compiles `interfaceBase` to every implementing object type, `asType` with an `interfaceTypeRid` to the implementers in the input set, and `interfaceLinkSearchAround { objectSet, interfaceLinkTypeRid }` by following each implementer's mapped link type from the stored side. `ONE_SIDE`, `A_SIDE` and `SOURCE` all start from the one side.
- `graphql-gateway` resolves `Ontology.interfaces(filter, pageSize, pageToken, excludeOntologyInterfaceRids)` (`LoadInterfaceRidsByFilterQuery`) and filters `ontologyInterfaces` the same way. an `OntologyInterfaceFilter` is `{ type: "OR" | "AND", clauses }`, and each clause can carry `ontologyInterfaceRid`, `extendsInterface` (direct or ancestor), `property` (a shared property rid in `allPropertiesV2`), `displayNameContains` / `apiNameContains` (either one may match, case-insensitive), `nestedClauses` and `notFilter`. checks within a clause are ANDed unless the clause type is `OR`.
covered by `server/test/ontology-interface-links.test.ts`. a headless Chromium run on port 6301 opened `/workspace/ontology/interface/ri.ontology.main.interface.Party`. it showed "Link type constraints 1 … Purchases Optional", and the Extensions tab, after the client sent `LoadInterfaceRidsByFilterQuery` with an `extendsInterface` clause, showed "Interfaces that extend Party 1 Buyer", with no console errors.

The five `/association/ontology/{ontologyRid}` operations persist typed entity/resource pairs in PostgreSQL. They support forward lookup by ontology entity RID, reverse lookup by resource RID, updates and bulk deletion scoped to one ontology.

## live metadata operations

- `GET /ontology/featureConfigurations` reads `ontology-feature-configurations` from the `fossantir` kv namespace and defaults `allowGothamTypeMappingUsage` to `false`.
- `GET /ontology/ontology/{ontologyRid}/organizationRids` returns the primary organization plus active branch organization markings when `ontologyRid` matches the main ontology, or `[]` for unknown ontologies.
- `POST /ontology/ontology/modify` routes through `modifyOntology`, matching `/ontology/v2/modify`.
- `POST /ontology/ontology/ontologies/load`, `.../load/all`, `.../load/bulk`, and `.../resolveOntologyRidsByApiNames` load the stored ontology version from `ontology-changes` in kv.
- `POST /ontology/entityDelegateDataset`, `POST /ontology/entityQueryableSource`, and `POST /ontology/ontology/bulkLoadEntitiesByDatasources` resolve object types against their backing dataset RIDs.
- `POST /ontology/ontology/loadMergedRebaseState` resolves requested entities from the active ontology store, and `loadAllObjectTypes` supports `pageToken` and `pageSize` pagination.
- `POST /ontology/ontology/getOntologyRidsForEntities` filters requested entity RIDs against known object, link, action, interface, shared-property, and type-group RIDs.
- `PUT /ontology/ontology/actionTypesForInterfaceType`, `PUT /ontology/ontology/actionTypesForInterfaceTypes`, and `PUT /ontology/ontology/connectedActionTypesForObjectTypes` derive matching action RIDs from the live interface and object-type stores, and `POST /ontology/getLinkMetadataForObjectTypes` returns the link types attached to each requested object type.

The six metadata operations above were reverified through the router in `server/test/ontology-metadata-live.test.ts`, including different object types, unknown identifiers, branch-scoped `modify` + `loadMergedRebaseState` via `branchRid`, and active branch organization markings on `GET /ontology/ontology/{ontologyRid}/organizationRids`. Traces show PostgreSQL or mutable ontology-store reads and input-dependent compute; the operation inventory predates these handlers and needs regeneration.
## modification operations

`/ontology/v2/create`, `/delete/{ontologyRid}`, `/load`, `/load/bulk` and `/update/{ontologyRid}` manage ontology metadata records in PostgreSQL kv and filter unknown RIDs. Version and branch identity cannot be overwritten by settings updates. These new metadata records do not partition the existing object runtime: entity mutation remains scoped to the default ontology. Entity history reads the existing version diffs; uniqueness checks compare supplied identifiers against registered object, link and action types. The dry run previews the existing mutation engine and reports duplicate object type api names without saving changes. `/modify/uninstall-product` accepts deletion-only modifications and delegates to that same engine; installing or updating entities through an uninstall request is rejected.

Trash and untrash update the Compass trash set and filter object and link type metadata; tag updates use the existing Compass tag store. These operations use simplified local semantics: history has no metadata pagination, and trash is not branch-scoped. Uniqueness request/response and history shapes are inferred. Tests: `server/test/ontology-modification-operations.test.ts`.

Updating an ontology other than the main one needs edit access granted on that ontology, and deleting it needs manage access on it. `load`, `load/bulk` and `load/all` leave out ontologies the caller cannot view. An ontology with no stored grants predates recorded owners: everyone can load it, and editors of the main ontology can change and delete it.

## read access

loads, searches and counts leave out an object type when the caller cannot read its dataset, a link type when either side is left out, and the built-in create, modify and delete actions of a hidden object type, whose parameters are its columns. custom actions are still listed for everyone. the uniqueness check still looks at every entity, so a hidden name is reported as taken. `server/test/ontology-metadata-read-access.test.ts` runs each read with and without `FOSSANTIR_ENFORCE_AUTHZ`.

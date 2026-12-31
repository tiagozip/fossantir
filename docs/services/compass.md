# compass

`server/services/compass.ts`, prefix `/compass/api`. backs the resource/folder tree in the file browser. reads the shared model in `server/lib/store.ts` (`byRid`, `childrenOf`, `resources`) so the tree reflects the seed datasets.

## resource lifecycle operations

`POST /resources/{rid}/name` schedules persistence of renames. Moves through `POST /folders/{rid}/children` or `POST /resources/move` persist the new parent, reject cycles and duplicate names, and change inherited permissions and descendant paths immediately. `server/test/compass-move-rename.test.ts` covers these effects across projects.

The Conjure resource operations use the shared persistent resource and branch stores. Folder, generic resource, service-project, hidden-resource, batch and autosave writes validate their parents and sibling names and are immediately visible through path resolution, batch lookup, ancestor, child, move and all-resource calls. Autosave publish moves the saved resource to its destination and clears its autosave marker. Registry applications come from persisted workspace application metadata; registry actions are filtered from the captured action grammar by resource types in the store. Favorites migration and the default branch name use Postgres KV records.

A trashed source, including a resource beneath a trashed folder, cannot be copied with `create-from` or moved out of trash by saving an autosave. Restore it before saving.

The operation extractor now pins `CompassService` to `compassApi`: recursive import inference previously attached 16 unrelated endpoint candidates. All 17 previously unhandled operations pass the focused scoring probe and traced router tests. Hidden folder creation preserves `isHidden`, and lifecycle tests verify filtered and paginated children, copied metadata, persisted autosaves, and registry actions appearing and disappearing as a resource type is created and trashed.

The bundle contracts carry `children/v2`, batch put and move arguments in request bodies. `PUT /paths`, `POST /resources` (`parentId`), and autosave publish (`destination`) use query parameters. `GET /all-resources` returns a `values` page with `nextPageToken`, consistent with other Compass listings. Router-level tests in `server/test/compass-live-operations.test.ts` cover all 17 `CompassService` lifecycle, folder, path, registry and autosave operations through `dispatch`.

`PUT /paths?path=...` is idempotent: creating a path and putting it again returns the same folder RID. Resource creation and autosave publication reject trashed destination folders. A failed publication leaves the draft available for a later save into a live folder.

## how the contract was recovered

the base path is not a literal in the bundles, but the conjure method paths are. every call is `this.bridge.call(ServiceName, methodName, httpMethod, pathTemplate, ...)`, so grepping

```
rg -oN 'bridge\.call\("[A-Za-z]+","[a-zA-Z0-9]+","[A-Z]+","/(resources|folders|hierarchy|paths|batch|trash|projects|favorites|home)[^"]*"' bundles/frontend -g '*.js'
```

dumps the whole compass surface. the services that share the `/compass/api` base are `CompassService`, `PathService`, `CompassTagsService`, `CompassCollectionsService`, `BranchService`, `NamespaceAndProjectService`, `OrganizationAndProjectService`, `TrashService`, and the authz/description/issue helpers.

## path service verification

`POST /batch/paths`, `POST /batch/resources-by-paths`, and `GET /resources?path=...` resolve the current shared resource tree. Unknown batch entries are omitted; renames immediately affect both directions. `server/test/compass-path-operations.test.ts` checks the round trip and rename.

## decorated resource shape

`getResource` and friends return a flat `DecoratedResource`. fields the client reads (found by grepping for `.resource.rid`, `directlyTrashed`, `isProject`, `namedAncestors`, breadcrumb rendering): `rid`, `name`, `description`, `path`, `created`/`modified` as `{time, userId}`, `lastModified`, `namedAncestors` (chain from root to self, each `{rid, name}`), `isProject`, `directlyTrashed`, `inTrash`, `isAutosave`, `isHidden`, `isPreviewResource`, `favorite`, `alias`, `status`, `operations` (compass op strings like `compass:read-resource`, `compass:write-resource`), `organizationMarkings`, `projectAccessMarkings`, `classification`. `isProject` is a real boolean field (`return t.isProject`), not derived from the rid. operation literals come from the `READ_RESOURCE:"compass:read-resource"` enum in the compass bundle.

## endpoints implemented (live, read store data)

- `GET /resources/{rid}` getResource -> decorated resource
- `POST /batch/resources` getResources -> map rid -> decorated (request body is a rid array; also accepts `{rids}` etc)
- `GET /folders/{rid}/children` getChildren -> `{values: [...decorated], nextPageToken}` with `decoration`, `filter`, `resourceTypeFilter`, `sort`, `limit`, and `pageToken` support
- `GET /folders/{rid}/all-children-rids` -> flat rid list (recursive)
- `GET /folders/home/v2` getHomeFolderV2 (and `/folders/home` if the capture is absent) -> the Home folder decorated
- `GET /paths?path=...` resolvePath and `GET /resources?path=...` getResourceByPath -> decorated resource at that path
- `GET /resources/{rid}/path-json` getPath -> path string
- `GET /resources/{rid}/parent` getParent -> decorated parent
- `GET /resources/{rid}/ancestors` getAncestors -> ordered array root..parent
- `POST /batch/resources/parents` -> `{ parentMap }` rid -> parent
- `POST /batch/resources/ancestors` -> map rid -> ancestors array
- `POST /batch/paths` getPaths -> map rid -> path string
- `POST /batch/resources-by-paths` -> map path -> decorated
- `POST /batch/resources/exist` resourcesExist -> map rid -> bool
- `GET /favorites` -> decorated favorite resources, `POST /favorites` and `DELETE /favorites` -> persist favorite state, `GET /timestamped-favorites` -> timestamped favorites, `GET /favorites-migrated` -> `true`
- `PUT /hierarchy/v2/batch/resources/projects` getProjectRidsForResources -> map rid -> enclosing project rid (live fallback; the capture for this exact path wins in `index.ts`)

## namespace batch lookups

`/hierarchy/v2/batch/namespaces` and `/hierarchy/v2/batch/namespaces/include-trash` accept both `PUT` and `POST`. the Compass client historically used `PUT`; Control Panel and Checkpoints use the same Conjure method over `POST`. both methods take a rid array or an object with `rids`, `namespaceRids`, `resourceRids`, `ids` or `resources`, and return a map keyed by namespace rid. entries include the decorated resource, `owningOrganizations`, `organizations`, deletion policy, filesystem settings, role sets and project markings.

verified with `bun test server/test/compass-namespaces.test.ts` and a headless Chromium visit to `/workspace/control-panel` on port 6207: the page renders the enrollment list, `POST /compass/api/hierarchy/v2/batch/namespaces` returns 200, and no `[stub]` line or space-details console error appears.

## previously served from captures

`/compass/api/categories` and `/compass/api/collections` are now handled live by `server/services/compass-extras.ts` rather than falling back to static captures. `/compass/api/folders/home`, `/compass/api/hierarchy/v2/batch/resources/projects`, and `/compass/api/registry/actions` still match recorded responses when present.

## verification

`services:` went from 1 to 9 (loader picked up the file, no `[router] skip`). every endpoint above returns valid json over `curl` on port 5201 and none appears in the `[stub]` log. the full compass UI does not finish rendering yet, but that is upstream of compass: the conjure client aborts before any `/compass/api` fetch because the `PALANTIR_TOKEN` cookie must be a real JWT and the multipass session-selection call is still unanswered, and some non-compass services (multipass, graphql-gateway) are being hit at the absolute foundry host. those belong to the auth/multipass slice.

## notes for the next agent

- the inner resource type is implied by the rid (`jP.of(rid).isFolder()/.isProject()/.isRoot()`, where `isRoot` is `isFolder() && locator === "0"`). the store's root rid is `ri.compass.main.folder.0` (with `ri.compass.main.folder.root` accepted as a backwards-compatible alias) so the frontend recognizes it as the root folder and renders breadcrumbs cleanly.
- `getChildren` takes `decoration`, `filter`, `resourceTypeFilter`, `limit`, `pageToken` query params. this handler supports them and paginates correctly.
- trash, tags, collections, branches, and project-role endpoints are wired across `server/services/compass.ts`, `server/services/compass-extras.ts`, and `server/services/compass-roles.ts`.

## shared create and edit permissions

Compass exports `operationsFor` so GraphQL roles and decorated resources grant the same operations. the current user receives the role regardless of the resource creator. folders and projects include `compass:write-resource`, `compass:create-autosave`, `compass:create-project` and `compass:import-resource-to`. GraphQL role cache identifiers include the resource rid because project and folder operations differ.

bundle `acc5453c` defines `hasEdit` as the `compass:write-resource` operation. bundle `d0097799` maps a null `childNameValid` to message `283ec192abb0.permissionDenied`. the existing gateway name resolver already returns true for an available name and false for a duplicate. `SaveResourceDialogQuery` reads `permissions.canEditMetadata`; this remains true.

`bun test scripts/permissions/check.test.ts` checks all seeded folders and projects with another creator, compares Compass and GraphQL operations, checks effective roles for the current user, and preserves duplicate-name rejection. headless Playwright on port 5340 saved a map and a notepad before and after the change. map reopening still fails on missing CSS chunk 87806, notepad reopening fails with an iterator error, and Contour startup fails on `enabledBoards`. these pre-existing blockers remain in `docs/todo.md`; all three apps reopening without console errors is not verified.

## ontology resource labels

the Ontology Manager resource label requires non-null `alias`, `inTrash`, `namedCollections` and `path`. ordinary resources now return an empty string for alias and an empty namedCollections array. alias is a string, and the label renderer calls trim on it. null makes the client display a permissions error even when the resource is readable.

## compass port reapplied, 2026-11-13

reapplied `todo/port-compass` onto current main. retained main's branches, search, permissions, namespace handlers, classification object and resource label fields. added folder creation with duplicate checks, description writes, decorated project hierarchy, shares and the `SearchProjectMarketplaceInstallations` query variant. updated the existing location handler without declaring it twice. folder types are `folder` and `project`, and `compass:isProject` is a string URL variable. writes remain in memory and reset on restart.

bundle `94657710` defines the shares, project hierarchy and location paths. bundle `08358015` reads `getShares(...).resources` and filters that array. headless Playwright with `chromium.launch()` on port 5503 reproduced "500: Server error" in Shared with you before the port. afterward it shows "No shared files". the datasets folder renders breadcrumbs and four rows before and after the port, with no console errors or uncaught exceptions in either final check. the server's Foundry fetch option stayed disabled.

both ported Compass tests pass and Biome passes for all three changed TypeScript files. `bun test server/test` reports 310 passing and one failing test. the unchanged Contour computation handler returns 404 for a malformed filter, while `server/test/contour.test.ts:70` expects 400. that failure also reproduces when running the Contour test alone. it is recorded in `docs/todo.md`.

`docs/todo.md` has no line for this port to remove. the project preview stub from the source branch remains recorded there.
## code editor project imports

`POST /projects/imports/{projectRid}/rids` now returns the real rids of resources imported into the project by reading `state.imports[projectRid]` which is maintained by the `compass-extras` writes. project import writes are implemented via `POST /projects/imports/{projectRid}/import` and `DELETE /projects/imports/{projectRid}/import`.

## linked items

`GET /compass/api/linked-items/{rid}` and `POST /compass/api/linked-items/{compassRid}` are wired to a simple in-memory map. `POST /compass/api/linked-items/unlink/{compassRid}` removes items. the Notepad client calls `.find()` on this result to resolve an optional `object.context` link.

## project previews

project previews now support writes by exposing `longDescription` in `Resource` and persisting it when `POST /resources/{rid}/description` includes `longDescription`. `batch-get` reads and returns it.

## delegated routes

the client bundles mount `UserHistoryService` and `CompassShareLinkService` via `fetchClient(..., "compassApi")`. requests such as `POST /compass/api/shares/links/hasShareLink/...` and `POST /compass/api/user-history/recently-viewed/...` are automatically rewritten and delegated to `share-link-service` and `workspaceSvc` natively.

## home and file operations

verified `/workspace/compass/home`, Files, Recent, the Projects quick filter, blank project creation, folder creation, rename, move, trash, and restore with the unmodified client on port 5474. `scripts/home-sweep/verify.mjs` runs the browser regression with `chromium.launch()` and rejects console errors. run it with Node and Playwright installed, or set `PLAYWRIGHT_MODULE` to an installed Playwright module. it blocks requests outside localhost.

- `POST /folders` accepts `name` and `parentId`. `POST /resources/{rid}/name` renames the shared resource.
- `POST /hierarchy/v2/projects-from-template` creates a project from the blank template exposed by the namespace GraphQL query.
- the GraphQL `moveResources` mutation updates the parent after checking destinations, cycles, and duplicate names. the move dialog needs the complete `GetResourceRelationshipsQuery` fragments from bundle `edde47591a7fcd686d901b3d5df9a24c8dbfad16b4b025dc806f47733831dee0.js`.
- `POST /batch/trash/add` and `/batch/trash/restore` accept arrays of resource rids. child listings hide trashed resources, descendants inherit trash status, and the search handler applies the project's path filter for its trash list.
- project decorations use `{project: {...}}` and include `cbacMarkingConstraint.markingIds` and `mandatoryMarkingConstraints`. namespace settings include `roleSetsByRoleContext`. resource `urlVariables` must contain the string `compass:isProject` for the client's open action to work.
- Recent consumes `RecentWithTimestamp` entries. the gateway now includes the missing `RecentsPopoverQuery` fragments from bundle `bde74d92c592645ccfb352109bff62d59d2660665476e98c7f1bc15a63eb916d.js`, and `/people/api/eventsink/create-events` records resource views.
- GraphQL responses include selected fields only, merge repeated selections, and preserve stable namespace identities. synthetic project portfolios and marking categories previously caused repeated cache refetches.

these mutations and recent views use the existing in-memory store and reset when the server restarts. durable storage remains unfinished. the assigned sweep had no line in `docs/todo.md` to delete.

## home sweep merge verification

ported `todo/home-sweep` onto current main while retaining dataset branch decorations, the wrapped filesystem lookup, shared create permissions, persistent profiles, live query indexing, and the newer GraphQL resolvers. both sides of the todo list remain. main reproduced a blocked New project dialog before the port. the browser regression scopes the move destination to its dialog so it cannot click the file list behind the overlay.

location paths retain decorated metadata and use `PROJECT` or `FOLDER` for `type`. bundle `87cebea3215d341f5697965ceb58a187f60325438a986baae620f4d87b77b323.js` checks `path[2].type === "PROJECT"` when building project navigation. returning `compass-project` hides the Trash link. the complete browser sweep passes without console errors on port 5474.

`PORT=5474 bun test server/test` passes all 303 tests. `npx biome lint` passes for all changed JavaScript and TypeScript files. no home-sweep merge item existed in `docs/todo.md`; the persistence gap remains listed.

## home sweep reapplication

reapplied `todo/merge-home-sweep` while preserving main's recent-view validation, application routes, notification and Marketplace resolvers, stable synthesized ids, directive handling, and null filesystem setting. namespace selection now resolves the full home namespace with a stable identity instead of the earlier root-only placeholder. the unmodified client reproduced a blocked New project dialog before the port on port 5502. the full headless browser sweep passes with no console errors after the port. the regression script now uses port 5502.

all 311 server tests pass. the required test run also exposed two existing Contour result-handler regressions, documented in `docs/services/contour.md`. Biome lint exits successfully with eight existing `noExplicitAny` warnings in that Contour handler. no home-sweep item existed in this worktree's todo list to remove. the source branch's persistence gap is retained there.

## current main reapplication

reapplied `todo/re-merge-home-sweep` on current main and retained its dataset permissions, Data Health, Notepad, job tracker, query variants, and application routes. the namespace and Data Health helpers each have one declaration. main already implements the source branch's Contour validation and result ownership checks, so its newer computation handlers remain unchanged.

on port 5620, headless Playwright reproduced the New project dialog without a name input before the port. after the port, `scripts/home-sweep/verify.mjs` passes project and folder creation, rename, move, trash, restore, Recent, Files, and the Projects filter with no console errors. the server used the authorized on-demand chunk loader. no bundle source was edited.

`PORT=5620 bun test server/test` passes all 347 tests after installing the existing server lockfile dependencies. `npx biome lint` passes for all four changed JavaScript and TypeScript files. no re-merge-home-sweep item existed in `docs/todo.md`; the two obsolete Contour failure entries were removed and the source branch's persistence gap was retained.

## parent of unparented resources

`GET /compass/api/resources/{rid}/parent` returns 204 when the resource has no parent or does not exist. the unmodified client checks `null != n` before it reads `n.rid`, so an empty `{}` body reached `ResourceIdentifier.parse(undefined)` and broke `/workspace/module/view/latest/{rid}` for modules created without `parentFolderRid`. verified on port 5303 with headless Chromium: the parent call returns 204, the module view loads, and the console stays clean. the order-dependent granular usage failure in `control-panel-contracts.test.ts` was the `top-resources` default cap of 50 resources: once earlier test files had created more than 50 datasets, the ranked list missed some and the granular rows no longer summed to the summary total. the test now asks for every resource.

## project previews

`POST /compass/api/projects/previews/batch-get` takes a JSON array of rids and returns an object keyed by rid. only rids that resolve to a `compass-project` appear, so folders and unknown rids are absent and the client shows them as not found. each preview has `projectRid`, `projectName`, an empty `longDescription`. preview writes are not implemented. `projectInfo` carries `rid`, `name`, `description`, `lastModified` and marking constraints. `markings`, `projectRoleSets`, and null `projectClassificationConstraint`, `accessRequestConfiguration` and `project` complete the shape. the client store is `projectPreviews`. it reads `projectPreviews[rid] ?? NOT_FOUND` from the `batchGetProjectPreviews` action in bundle `0835801566...js`.

## compass extras and full app sweep

`server/services/compass-extras.ts` implements the remaining `/compass/api` surface for Data Catalog collections, category and tag assignments, promoted status, favorites, web links, permanent trash deletion, role grants, and project file references, persisted via `server/lib/compass-state.ts`.

- `GET/POST /categories`, `GET/POST /tags`, `PUT/DELETE /tags/{rid}`, `POST /batch/tags`, and `POST/PUT /tags/resources*` back resource tagging.
- `GET/POST /collections`, `POST /batch/collections`, `GET/PUT/DELETE /collections/{rid}`, `GET /collections/{rid}/children`, `PUT /collections/resources/{rid}`, `POST /batch/collections/resources/update`, and `GET /collections/children` back Data Catalog collections, collection detail pages and promoted items. `collectionRecord.securedProperties` includes `requiredCategories: []`, `defaultGroupingCategory: null`, `isOrdered: false`, `longDescription: ""`, and `organizationMarkings: []`, and `collectionRecord.operations` includes `compass:collections:edit-settings`, `compass:collections:delete`, `compass:collections:add-resources`, and `compass:collections:remove-resources`. `GET /collections/children` attaches a `collections` index map (`Record<collectionRid, number>`) to each returned resource so the client populates collection child counts and the Data Catalog Files view. Gatekeeper grants admins collection creation and tag operations on the synthetic `ri.compass.main.collection-root.0` rid. GraphQL `updateResourceStatuses(rids, status: PROMOTED)` persists promoted status and feeds the same Data Catalog Files listing.
- `POST /web-links` creates `web-link` resources and `POST /batch/web-links` returns `{ [rid]: { address } }`.
- `POST /roles` (`OrganizationAndProjectService.getResourceRoles`) returns `resourceRolesResultMap` with `compass:manage` for the current user so the project reference picker opens cleanly.
- `POST /projects/imports/{projectRid}` (`getImports`), `POST /projects/imports/{projectRid}/import` (`importResources`), and `DELETE /projects/imports/{projectRid}/import` (`removeImports`) store and return `importedFileSystemResource` records with `resourceRid`, `name`, `path`, `urlVariables`, `isHidden`, `satisfiesConstraints`, `isExemptFromMarkingConstraintChecks`, and `importedAt` so project file references persist across restarts.
- `GET /registry/uploaders` returns the seven uploader rules (`.code-template.json`, `.macro`, `.template.tgz`, `.legacy-macro`, the `salt:blobster:create` fallback to `/blobster/api/salt`, `.(csv|tsv)` to `/blobster/api/foundry`, and `.slate.json`), and `POST /resources/{rid}/checkNames` checks candidate child names in a folder so the Compass file upload dialog works end-to-end.
- GraphQL `project` in `server/services/graphql-gateway.ts` includes `defaultResourceQueueRoutingRulesV2: []`, `priorityBranchResourceQueueRoutingRulesV2: []`, and `resourceQueuePriorityBranchName: null` so the Resource queues sidebar panel renders without error.
- `PUT`/`POST /hierarchy/v2/batch/namespaces` and `/hierarchy/v2/batch/namespaces/include-trash` resolve namespace metadata (`rid`, `name`, `organizationRid`) using the shared `org.rid` from `server/lib/store.ts`.
- resource types beyond the dataset slice are `Resource.type` values in `server/lib/store.ts`. media sets (`mio`), map templates (`opus-server`), vector workbooks (`vector`) and solution design diagrams (`solution-design`) register themselves on create, and `graphql-gateway.ts` `resourceKind` maps them to the client's service and type names. the file list label comes from the client's action registry matched on the rid, so a type needs a rid of the form `ri.<service>.main.<type>.<id>` that the registry knows. compute modules use `ri.foundry.main.deployed-app.<uuid>` for that reason.

## organization and project hierarchy

`server/services/000-compass-organization-project.ts` implements the legacy `OrganizationAndProjectService` contract over the shared organization, Compass resource, hierarchy-v2 metadata, favorite, import and role-grant stores. Organization create/update and project contact information are persisted in Postgres. Project create/update, service-project conversion, filesystem ids, scopes, imports, markings, role changes, search, locations and namespace/organization listings derive from caller input and the shared tree. `PUT /roleSets` reads role sets for existing requested resources from hierarchy metadata. `server/test/compass-organization-project.test.ts` creates an organization and two projects, then verifies state round trips, filtering, pagination, dry-run conversion, changing role sets, movement, imports, roles, markings, contacts and search.

`server/services/compass-hierarchy.ts` implements the `NamespaceAndProjectService` v2 write surface. Namespace and project creation updates the shared Compass tree and persists request metadata in Postgres. Maven-group lookup, enrollment prefixes and quotas derive from that metadata. Resource-to-namespace lookup walks the live tree. Namespace/project updates, filesystem ids and access-request configuration round trip through the same state. Project conjunctive markings include descendants, and deleted organization markings are removed using the persisted marking registry while preserving active markings. `server/test/compass-hierarchy-v2.test.ts` drives all 14 write and lookup operations through `/compass/api`, including generated project-rid reservation, service projects and selective marking removal. Success shapes without a tenant capture are inferred from the adjacent hierarchy-v2 operations in the client.

## resource type label gap

the Compass folder table still shows `-` for some rows even when `/compass/api/registry/actions` already contains the right default action labels. verified on port 6300 with headless Playwright and `Authorization: Bearer bypass`: the `aip-skill` row `ri.aip-agents.main.skill.flights-ops-briefing` loads from `/compass/api/folders/.../children`, receives `urlVariables` including `service: "aip-agents"`, `type: "skill"`, and `resourceType: "aip-agents:skill"`, and `/compass/api/registry/actions` returns the captured default action with label `AIP Skill`; the UI still renders `-` in the `RESOURCE TYPE` cell. this narrows the remaining bug to a client-side matching expectation beyond the current decorated-resource payload, not the server's action registry capture.

## home folder metadata

`POST /compass/api/batch/folders/home/metadata` takes the home folder rids and returns, per rid, `{userId, username}` of the current user. `/workspace/resource-management` calls it.

## new menu create flows

the tenant's Compass new menu offers Folder, Web link, Upload files and 49 resource types. the 49 labels are in [compass-new-menu.txt](../reference/compass-new-menu.txt). each one is a `create` action in the captured `/compass/api/registry/actions` body, and the client opens that action's `url` under `/workspace`. `server/test/compass-new-menu.test.ts` checks that every label has a create action and that its url lands on an app route with its own shell. Media set and View point at `/workspace/data-integration/dataset/create-media` and `/create-view`, which used to fall through to the Compass shell, so `server/lib/legacy-route.ts` now redirects the `dataset` app out of the legacy prefix as well.

the registry also holds eight create actions the tenant menu hides, gated on a global acl the tenant lacked: Form, Report, Symbol Type, Code Workbook, Map layer, Preparation, Agent and Workflow Builder. Stream's create action has no method and Cipher channel's uses POST. the test only checks that their urls land on a served app.

The five collection membership, children and order operations use the persisted compass collection state. `server/test/compass-collections-operations.test.ts` writes membership, checks both child views and resource/project lookups, reorders and clears order, then verifies the persisted flag and removal. The bundle exposes the operations but the exact request and response bodies remain inferred.
## aliases

`POST /batch/aliases` (`CompassAliasService.setAliases`, `server/services/compass-alias.ts`) takes a map of rid to alias, checks write access and that every rid exists (404 `Compass:NotFound` otherwise), stores it in `state.aliases` in `server/lib/compass-state.ts` and answers 204. an empty string clears an alias. `decorate` returns the stored value as `alias`. `server/test/compass-alias.test.ts` exercises the operation through router dispatch, verifies write/read/clear behaviour, and verifies an invalid RID in a batch prevents changing the valid RID. The test also checks two distinct resource aliases survive a partial clear and are saved in PostgreSQL.

# workshop

file: `server/services/workshop.ts`. the client's `workshopApi` resolves to `carbonApi`, so every Workshop service lives under `/carbon-server/api`, next to `carbon.ts`. the workshop service registers the same prefix and only answers its own paths, returning undefined otherwise so carbon's handlers still run.

## endpoints covered

`WorkshopModuleConfigurationService`, all under `/carbon-server/api`:

- `POST /modules/v2` (createNewModuleV2) creates a module, adds a `module` resource to the store and returns `{ module, context }`.
- `POST /modules/v2/{rid}/versions-latest`, `versions-published`, `versions-published-or-latest` and `versions/{version}` return `{ module, context: {} }`.
- `POST /modules/v2/{rid}/metadata` returns `{ results: [metadata] }`, `POST /modules/v2/metadata` returns `{ responses: [{ metadata }] }`.
- `PUT /modules/v3/{rid}` and `/v4/{rid}` save a version. a `branch` of `{type:"rid", rid}` saves onto that branch, which is created from main on first save.
- `POST /modules/v2/{rid}/...` reads and `POST /modules/v2/metadata` take `branch` and read that branch's line. an unknown branch returns 404 `Workshop:BranchNotFound`. branch metadata carries `branchedModuleMetadata: {branchRid, latestRebaseWithMain}`.
- `GET /modules/{rid}/branches` lists the branch rids that hold the module. the GraphQL `WorkshopModule.branches` field returns the same rids as `OntologyBranch` nodes, which fills the branch selector.
- `GET /modules/{rid}/routes/{version}` returns `{route}`.
- `GET /modules/{rid}/scopes/{version}` returns `{kioskModeScopes}` with `objectTypeScopes`, `linkTypeScopes`, `functionScopes`, `functionTypeScopes` and `embeddedApplicationScopes`, derived from the `ontologyEntitiesUsed` stored at that version. an unknown version returns 404.
- `POST /modules/editors/{rid}` marks the caller as an active editor (90 second window) and returns `{latestModuleVersion, userIds, userIdsOnBranch}`. the editors header only shows with more than one editor.
- `POST /modules/branch/deployed-modules` returns `{modules: [{moduleRid, version}]}` for published modules. no client call site exists, so the shape is a guess.
- `GET /modules/branch/{branchRid}/module-rids` returns `{moduleRidsWithAccessLevels: [{moduleRid, accessLevel}]}` for modules with that branch. an unknown branch returns an empty list.
- `POST /modules/v2/revert/{rid}` copies `version` from the source branch onto the target branch as a new version and returns `{module, context}`. an unknown version returns 404 `Workshop:ModuleVersionDoesNotExist`.
- `POST /modules/duplicate/{rid}` and `/modules/v2/duplicate/{rid}` create a new module named `<title> (copy)` from `version` (default latest) in `destinationFolderRid` (default the source folder).
- `POST /modules/{rid}/rebase/{branchRid}` commits the client-rebased definition onto the branch and returns `{rebasedModuleVersion}`. a `versionOnMain` that is not the current main version returns 409. `POST /modules/{rid}/merge/{branchRid}` copies the branch head onto main, removes the branch and returns `{moduleVersion}`. a branch whose last rebase is not the current main version returns 409 `Default:Conflict`.
- `POST /modules/bulk-publish` takes `{modulePublishStrategies: {rid: {type:"targetVersion", targetVersion}}}` and returns `{modulePublishResponse: {rid: status}}` using the client's status enum. `POST /modules/{rid}/remove-publishing` clears the published version.
- `POST /modules/bulk-update-preview` and `/modules/bulk-update` rewrite `functionVersion` next to a matching `functionRid` in each module's definition and metadata. `latestVersion` and `targetVersion` strategies are checked against the function registry's versions. the preview reports `moduleEntities`, `bulkFunctionUpdateMap` and writes nothing. without `allowPartialUpdates`, any failed function version fails every module that needed a change with `MODULE_FAILED_TO_UPDATE`.
- kiosk: `POST /modules/{rid}/session-grant/{version}` returns `{sessionGrantId, kioskModeSessionId}`. `POST /modules/{rid}/refresh-session/{id}` returns `{kioskRefreshResult}` with the status enum (`SUCCESS_VALID_AND_REFRESHED`, `FAILED_SESSION_NO_LONGER_ACTIVE`, `FAILED_MODULE_NOT_ALLOWED`, `FAILED_MODULE_DELETED`, `FAILED_DIFFERENT_USER`). `POST /modules/{rid}/store-token/{id}` stores the token and `POST /modules/revoke-session/{id}` deactivates the session.
- `WorkshopModuleDraftService`: `POST /module-draft/{rid}` (body `{versionManifest, branch}`) returns `{moduleDraft}` or `{}`, `PUT .../update` stores a draft and `PUT .../clear` deletes it. drafts are kept per module and branch, and a save or revert on that line discards its draft.

an unknown rid returns 404 with `{ errorCode: "NOT_FOUND", errorName: "Default:NotFound", errorInstanceId, parameters: { moduleRid } }`.

## shapes inferred

read from the bundle's deserializer (module `948634`) and the creation code. a module is `{ rid, metadata, definition, publishedVersion? }`. the client turns `definition` into a map-based structure, so `widgets`, `variableDefinitions` and `derivedProperties` are plain objects. `layout` is `{ baseLayer, layers, pages }` where a layer is `{ id, displayName, layoutDefinition }`. the layout is a `flexV1` row with one empty child. `routeDefinition` is `{ routeParams: [] }`.

## data source

modules come from store resources whose type is `module`, plus modules created at runtime. none exist in the seed, so the list starts empty. unpublished modules omit `publishedVersion`.

## browser verification

headless Chromium on port 6409 opened `/workspace/module` with no page errors, no console errors and no new `[stub]` lines. the landing page renders the Workshop title, the Create new module action, template cards, recents and marketplace examples. clicking Create new module opens the save dialog with `File name`, `Location`, `Demo Project`, `Browse`, `Cancel` and `Save`, which confirms the client reads more metadata than `version`, `title` and `icon`: the create flow also uses `tabTitle`, `versionDescription`, `createdBy`, `createdAt`, `updatedBy`, `updatedAt`, `published`, `ontologyEntitiesUsed` and `versionRequirements`, all of which are now documented from live responses instead of guesswork.

## not verified or not done

custom widget update strategies are ignored, because the widget registry holds no manifests, so the bulk map is returned empty. kiosk grants are tracked in `POST /multipass/api/sessions/selection` by updating `scopedSession` and mutating its type. kiosk sessions and editor presence live in memory; branches, drafts and modules persist in postgres. branching, editors, kiosk session routes, duplicate, revert, bulk update preview and publish were exercised by API tests in `server/test/module-branches.test.ts`; browser verification remains limited to the landing and create dialog because the editor flows behind branch, sort and filter controls were not fully driven end to end.

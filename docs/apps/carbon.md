# carbon

`server/services/carbon.ts` serves `/carbon-server/api`. the real client runs at `/workspace/carbon`, with the home workspace at `/workspace/carbon/ri.carbon.main.workspace.home/home`.

## storage

each workspace version is one row in `carbon_workspace_versions` (`rid`, `version`, `is_published`, `configuration`, `metadata`, `created_at`, primary key `rid` and `version`). memberships live in `carbon_workspace_members` as a `group_ids` text array per workspace. both tables come from `server/db/migrations/060_carbon.sql`. the home workspace is seeded as version 1, published, on first start.

state from the old `kv` blob (`carbon` / `state`) is imported once on startup and then deleted from `kv`. non-home workspaces from that blob are registered in Compass in the same pass.

## contracts

- `GET /configuration/config-for-carbon-sessionV2` returns `allAvailableWorkspaces`, an array of rid strings in creation order.
- workspace reads return `{ rid, configuration, metadata }`. configuration requires `parameters`, `moduleShortcuts.primary`, `moduleShortcuts.secondary` and `homePage.internalHomePage.columns`. each column contains `sections`.
- metadata includes `displayMetadata`, `discoverableModules` and `versionMetadata`. the client reads `versionMetadata.version` and `isMarkedAsPublished` before rendering. `versionMetadata.timestamp` is stored when the version is written, so it does not change across restarts.
- `POST /configuration/workspace/search` returns `{ results: [{ rid, displayMetadata, discoverableModules, versionMetadata }], recents }`. the request has `query.keywords` and `query.limit`. results use the newest version of each workspace.
- `POST /configuration/workspaces/metadatas` returns a map under `workspaces`. the `version` selector has three shapes:
  - `{ type: "specificVersion", specificVersion: n }` returns that version.
  - `{ type: "latestPublished", latestPublished: {} }` returns the newest version with `isMarkedAsPublished` true. a workspace with no published version is left out of the map.
  - anything else, or no selector, returns the newest version, which is the draft when one exists.
- `POST /configuration/workspacesV2/create` returns `{ workspace }`, with defaults for omitted homepage and parameter configuration. the version is published. the workspace is registered in Compass under `parentFolderRid`, or the Home folder when that rid does not exist. the Compass resource type is `carbon-workspace` and its rid matches the workspace rid.
- `POST /configuration/workspaceV2/{rid}/update` accepts the editor's configuration, display metadata and version metadata. it checks `expectedCurrentVersion` under a row lock and returns `{ newVersion }`. stale writes return 409. the client always sends `isMarkedAsPublished: false`, so editor saves are drafts. a request with `versionMetadata.isMarkedAsPublished: true` promotes the new version. the Compass resource name follows the title.
- `GET /configuration/workspaceV2/{rid}/version/{version}` reads a stored version. unknown workspaces and versions return 404.
- `POST /configuration/workspace/{rid}/version-history` returns `{ versionHistory: [versionMetadata], nextPageToken }` newest first. the request takes `limit` and `pageToken`. `pageToken` is a version number. the next page holds versions below it, and `nextPageToken` is null on the last page. without `limit` the response holds every version. the client asks for 20 rows at a time and scrolls for more.
- `POST /configuration/workspace/{rid}/delete` removes every version, the membership row and the Compass resource, and returns `{}`. unknown workspaces return 404 and the home workspace returns 400.
- workspace member reads and writes use `groupsWhoAreMembers`.
- the default home page is three columns holding a `modules`, an `objectTypes` and a `savedExplorations` section. the editor's YAML schema requires exactly three columns, so create, update and reads replace any other column count with that default. this matches what the client renders when `columns` is empty.
- `GET /configuration/organizations` returns `{ configurations: { <org rid>: { versionMetadata, workspaces, displayMetadata, landingPageConfiguration? } } }` for the single fossantir organization. `workspaces` holds the promoted workspace rids, minus any that no longer exist or are trashed. the state lives in `kv` under `carbon` / `organization`.
- `POST /configuration/organization/{rid}/update` takes `expectedCurrentVersion`, `workspaces`, `displayMetadata` and `landingPageConfiguration`, bumps the version and returns `{ newVersion }`. a stale version returns 409 and an unknown organization 404. the Access tab "Promoted" toggle and the organization "Configure" dialog (dark mode) both use it.
- `GET /configuration/organization-display-metadata` returns the organization `displayMetadata`. the default is `{ enableDarkMode: false, headerMenuOptions: { coreFoundryLinksSection: { coreFoundryLinks: [] } } }`. the Configure dialog renders nothing without `displayMetadata`.
- `POST /multipass/api/organizations/info` returns `[{ rid, displayName, name }]` for the fossantir organization. the promoted workspaces panel calls it and runs `.find` on the result.
- a workspace that is trashed in Compass, directly or through its project, is left out of the session list, search, the metadata map and the current-version read, which returns 404. restoring it from Compass brings it back. the editor's "Move to trash" button sends the GraphQL `TrashCarbonWorkspaceMutation`, handled by the `trashResources` resolver in `graphql-gateway.ts`. the client then returns to the workspace chooser.
- `POST /resource-updates/{rid}/new` returns `{ updates: { welcomePage: [] }, userLastSeen }`.
- `POST /resource-updates/{rid}/all` returns `{ updateElements: [] }`. `GET /resource-updates/{rid}` returns `{ welcomePage: [] }`.
- the shared notifications service handles `/notifications/latest` with the existing `{ values: [], nextPageToken: null }` response.

## client gaps found while testing

- the carbon client has no control that sends `isMarkedAsPublished: true`. the publish button on a previewed version still sends `false`, so promotion through the editor is not possible in this client build. the server honors the flag, and promotion was run from the page context.
- the carbon client has no caller for `deleteWorkspace`. deletion is reachable through the API only.
- the version history dialog decides "Published" and "Draft" tags from the rows it has loaded. until the page holding the latest published version loads, every loaded row can show as published. this is client behavior and the server returns the correct flags.

## SecurityContext warning

the warning `This call is missing a SecurityContext provider` is not caused by the response shape. the stack leads to `useSecurityContext` in the object types home widget (`c7d7e2f1d4cc8df133f985e7094fb81047edc89adeea74adf55a9134e6fc74a6.js`, component `td`), which is rendered with no `SecurityContext` provider above it. the client picks the default home layout whenever `columns` does not have exactly three entries, and that default includes the object types section. a configured three-column home that also includes an object types section still logs the warning, so the response cannot silence it. the fix belongs in the client tree.

## verification

headless Playwright on port 5309 with `chromium.launch()` and a fresh `fossantir_carbon` database:

- the create dialog creates `Lab <token>` under Demo Project. the editor opens the new workspace.
- a description edit saves as v2, a draft.
- the promotion update returns `newVersion: 3`. `latestPublished` returns v3 and the history dialog shows the Published tag.
- 20 more drafts, then the history dialog loads the first 20 rows and fetches the rest with `pageToken: 4`. all 23 rows load down to v1.
- the workspace is listed in Compass under Demo Project.
- the delete call returns 200, then the workspace returns 404 from the workspace read, drops out of the session list and disappears from Compass search and the Compass file table.

`bun test server/test/carbon.test.ts` passes eight tests, including lifecycle coverage for promotion, paging, Compass registration, deletion, organization configuration, editors, homepage lookup and the chooser's published metadata lookup. the legacy kv import was checked on a clean database.

## earlier port notes

ported the missing carbon handlers and regression test from `swarm/carbon`. main already had the identical captured shell and session cookie setup. the notifications latest alias preserves main's populated notification responses.

headless Playwright on port 5463 reproduced the missing `versionMetadata.version` crash and `t.values is not iterable` before the port. after the port, the chooser and home render, including eight demo object types. the client contract is in `9a3f172161825479fe50df5bd26e43a0de1970bdffbf8465a855f6a21f701622.js`. remote bundle fetching stayed disabled.

## client gaps that are not server bugs

- the "Open workspace" button loads the Compass resource selector in the current bundle set. webpack chunk 34213 (`f3dd5ddf...js` plus `595f116d...js`, `c990badd...js`, `2c22c3a7...js`, `161304e8...js` and `6ff6db6b...css`) is present in `bundles/frontend`, and the dialog renders with no chunk request failure.
- the YAML editor logs `window.jsyaml not defined, CodeMirror YAML linting cannot run`. the bundled CodeMirror lint addon reads a global that the client never sets, so YAML syntax errors are not underlined. the structural schema check still runs.

## organization configuration, editors and homepage lookup

- `GET /configuration/organization-configuration` returns the same organization view as one entry of `/configuration/organizations` (`versionMetadata`, `workspaces`, `displayMetadata`, optional `landingPageConfiguration`). the client caches it in `organizationConfigurationCache`. no screen calls it, so the shape follows the organizations map.
- `GET /configuration/organization/{rid}/editors` returns `{ groupsWhoAreEditors: string[] }` and `POST .../editors/update` replaces the list (deduplicated; a non-array or non-string entry returns 400). the list is stored in kv `carbon/organization-editors`. the shape is inferred from the workspace members pair (`groupsWhoAreMembers`), because the bundles only contain the generated wrappers. an organization rid other than the local one returns 404.
- `GET /configuration/workspaceV2/loadLatestInternalHomepageConfiguration/{rid}` returns `{ homePageConfiguration }`, the `internalHomePage` of the newest version that has one, so reverting a module-backed home page in the config editor restores the last internal layout. a workspace that never had one gets the default three columns. unknown or trashed workspaces return 404. the caller is `ModuleBackedHomeTabSelector` in `7681f030...c1c.js`, which throws "Could not load default homepage configuration" on a falsy reply.

covered by `server/test/carbon.test.ts`.

## bare route sweep

sweep `/workspace/carbon` on its bare route. on 2026-11-27 a fresh database on port 7402 showed the native "Select a workspace" chooser with the seeded Home workspace. after creating `Carbon sweep lab` through `POST /configuration/workspacesV2/create`, the chooser displayed that workspace and its stored description. the browser fetched the new rid through `GET /configuration/config-for-carbon-sessionV2` and its published title and description through `POST /configuration/workspaces/metadatas` with the `latestPublished` selector. both sweeps had zero chunk 404s, console errors, page errors, failed responses and stub calls. no replacement chunks or redirects were needed.

the session config accepts a `defaultWorkspace` (`{ rid, metadata, configuration }`, read by module `673028` in `9a3f1721...js`), which would open that workspace instead of the chooser. the server leaves it unset because there is no per-user default setting yet, and opening the home workspace brings in the SecurityContext warning described above.

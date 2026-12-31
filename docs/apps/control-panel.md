# control-panel

prefix `/control-panel/api`, file `server/services/control-panel.ts`. the control panel app (`/workspace/control-panel`, main bundle `3e6c8d4e...js`) calls this base through `EnrollmentService`, `EnrollmentManagementService`, `EnvironmentService`, `DomainService` and `AuthenticationProviderService`. no captured body exists, so the shapes below come from reading the client code that consumes each response.

the seeded enrollment name is stored in postgres. enrollment hosts, the default file system flag, and org settings are module-level and mutable.

## enrollment management (`/admin`)

- GET `/admin/customers`, `/admin/enrollment/infos`: list of the one enrollment
- GET `/admin/enrollment-rids`, `/admin/enrollment-by-auth-header`, `/admin/customers/{rid}`
- GET `/admin/hosts/{host}/enrollment-rid`, `/admin/enrollment/org/{orgRid}`: enrollment rid
- PUT `/admin/enrollment/infos`, `/admin/enrollment/organizations`, `/admin/enrollment/hosts`: batch lookups, body is a list of rids, answer is a map keyed by rid
- GET/PUT `/admin/enrollment/{rid}`: enrollment. the native rename dialog sends `{ customerName }`; PUT requires an admin, persists the name in postgres and updates subsequent list and GraphQL reads. `{ name }` also works for existing callers.
- GET/PUT `/admin/enrollment/{rid}/hosts`: host list
- GET `/admin/enrollment/{rid}/hosts/v2`: `{ enrollmentHosts, enrollmentDefaultHost, organizationHosts: { [orgRid]: { primaryHost, additionalHosts } } }`
- GET `/admin/enrollment-creation-info`: `{ enableCreation: false, fileSystemMode: { type } }`
- `.../application-and-extension-restrictions` returns `{ applicationRestrictions, extensionRestrictions }`, each `{ type: "noRestrictions", noRestrictions: {} }`. with an empty object every settings card shows the ENTERPRISE lock, because the shell only marks an extension entitled when the type is `noRestrictions` or the id is in `allowedExtensions`.
- GET `.../customer-data-allowed` (true), `.../creation-status`, `.../creation-settings`, `.../organization-creation-info`, `.../application-and-extension-restrictions`
- PUT `.../register-for-deletion`, `unregister-for-deletion`, `set-pltcorp-support-organization`: no-op, null

enrollment shape: `{ rid, name, organizations, hosts, defaultOrganization, pltcorpSupportOrganizationRid, creationStatus: "CREATED", creationTime, markedForDeletion, createdAt }`. the environment screen sorts by `name` and polls while any `creationStatus` is `CREATING`.

On a fresh database, `/workspace/control-panel` shows the seeded enrollment and available platform. A headless browser renamed it through Actions → Rename enrollment; the client sent `{ customerName: "Flight Operations" }`, then reloaded the list with that name. After restarting the server, the sweep still showed the renamed enrollment with zero chunk 404s, console errors, stubs or failed requests. The initial list uses `/enrollments/rids`, `/enrollments/by-rids` and the batch organization and platform lookups; creation of additional enrollments remains disabled.

## enrollments (`/enrollments`)

- GET `/enrollments/rids`: `{ rids }`
- PUT `/enrollments/by-rids` with `{ rids }`: `{ enrollments: { [rid]: enrollment } }`; unknown rids are omitted from this and the organizations and platforms batch lookups.
- PUT `/enrollments/by-rids/organizations` with `{ enrollmentRids }`: `{ organizationsByEnrollments: { [rid]: [{ orgRid, name, ... }] } }`. the shell reads `orgRid` from each entry, a bare rid string turns into `organizationRids: [null]` downstream.
- PUT `/enrollments/by-rids/platforms`: `{ platformsByEnrollment: { [rid]: ["FOUNDRY"] } }`, `/by-organizations/platforms`: `{ platformsByOrganization }`
- GET `/enrollments/by-auth-header`, `/by-host/{host}`, `/by-organization/{orgRid}`, `/{rid}`, `/{rid}/organizations`

## environment, domains, edge

- GET `/environment/available-platforms`: `{ platforms: ["FOUNDRY"] }`, `/environment/is-itar`: false, `/environment/applied-apollo-labels`
- GET `/domain/migration-status`, `/domain`, `/domain/all-domain-names`, `/domain/pltcorp-root-domain-names`, `/domain/environment-base-domain-names`
- GET `/control-panel/edge-settings`: `{ edgeModeEnabled: false }`

## authentication providers (`/authentication-provider`)

one built-in OIDC provider, `ri.multipass..authentication-provider.fossantir`, shown on the Authentication screen.

- GET `/authentication-provider/enrollment/{rid}`: `[{ rid, provider: { type: "oidc", oidc: { name, displayName, enabled, issuer, clientId, organizations, ... } } }]`
- GET `/authentication-provider/{rid}`: the provider union
- GET `/authentication-provider/enrollment/{rid}/creation-info`
- PUT `/authentication-provider/categories` with a list of provider rids: `{ [rid]: { type: "userDirectoryV2", userDirectoryV2: {} } }`. it has to be v2. a v1 `userDirectory` category makes the user directory screen see `isMigrated: false` with migration status COMPLETE, and it calls `window.location.reload()` forever.

## multipass overrides

these live in `control-panel.ts` as extra exported services with prefixes longer than `/multipass/api`, so the router tries them first and anything they return `undefined` for falls through to `multipass.ts`.

- PUT `/multipass/api/organizations/v2/all`, `/v2/metadata`, `/v2/metadata/marking`: `{ [orgRid]: { organizationRid, displayName, ... } }`. the shell maps `organizationRid` to `orgRid` and `displayName` to `name`.
- GET `/multipass/api/organizations/v2/metadatas`, PUT `/v2/permissions`
- POST `/multipass/api/organizations/access` with `{ organizationRids }`: `{ hasAccessOrganizationRids }`
- POST `/multipass/api/authz/markings/access/organization-members` with `{ organizationRids }`: `{ members: { [orgRid]: [userId] } }`. organization management shows `members.length`.
- POST `/multipass/api/organizations/{orgRid}/administrators` with `{ principalIdMap: { [principalId]: types[] } }`: 204, for instance admins and the organization's own administrators. overrides sit on top of the admin flags from accounts, and an empty list removes the principal. `/v2/permissions` reads the merged map.
- POST `/multipass/api/authz/markings/access/organizations` returns stored guests as `{ guests: { [orgRid]: [{ principalId, principalType }] } }`. POST `/authz/markings/access/update` with `[{ markingId, principalIdsToGrant, principalIdsToRevoke }]` edits them (204).
- GET and PUT `/multipass/api/authz/markings/markings/{markingId}` (the id is the last segment of the org rid) returns `{ marking, markingPermissionInfo: { permissions: { ADMINISTER, DECLASSIFY, USE } } }`. `PUT` takes `permissionsToAdd` and `permissionsToRemove` keyed by role. `DECLASSIFY` maps to the `UNMARK` administrator type. all of this is in memory and resets on restart.

## graphql fields

`server/services/graphql-gateway.ts` resolves these fields directly through its resolver table and `completeField` from `lib/gql-synth`. synthesized `_id` values use the field path and arguments to keep Apollo cache ids stable between requests.

- `enrollment(rid)`: the control panel enrollment with `permissions` (monitoring, usage labels, resource metrics), `customerDataStatus`, `aipEnablementStatus`, `organizationLimit`, `customerOrganizationCount`
- `stargateUserDirectory(rid)`: `userCount`, `createdAt`, `usersV2 { values, nextPageToken }` built from `store.principals` users, `quotas.maxUsers`, inactivity and email domain settings
- `authenticationProvider(rid) { stargateUserDirectory { rid } }`, `currentStargateUser`, `stargateIsPalantirUser`
- `billingEntities`, `billingEntity(rid)`: see `docs/services/usage-aggregator.md`

the resolvers are exported as `controlPanelResolvers` and `usageResolvers`. the gateway imports both maps, and no admin interceptor remains.

## workspace settings

`server/services/workspace-settings.ts`, prefix `/workspace/api/settings`, backs the organization and enrollment settings pages such as Platform experience. state is stored in postgres, see [workspace-settings](../services/workspace-settings.md).

- POST `/settings/organizations/{orgRid}/settings-v2` and `/settings/enrollments/{rid}/settings` with `{ settingNames }`: `{ settings: [union] }`, only the configured ones
- PUT `/settings/organizations/{orgRid}/setting-v2` with the setting union itself, PUT `/settings/enrollments/{rid}/setting` with `{ setting }`. the stored key is the union `type` in upper snake case (`homeUrl` is `HOME_URL`), which is what DELETE `{ settingNames }` uses.
- POST/PUT `/settings/organizations/{orgRid}/groups`: `{ settings: { [settingName]: groupSettings } }`
- GET `/settings/organizations/{orgRid}/application-settings`: `{ applicationSettings: [] }`
- POST `/settings/organizations/batch-v2`, `/contentSecurityPolicyBlocklist`, `/defaultContentSecurityPolicy`, `/get-pending-*`

## compass namespaces

added to `compass.ts` because the enrollment page lists spaces: GET `/hierarchy/v2/all-namespace-rids` returns the root folder, PUT `/hierarchy/v2/batch/namespaces` maps rid to `{ rid, resource }`, PUT `/hierarchy/v2/batch/resources/enrollments` maps rid to the enrollment rid.

## file systems (`/filesystems`)

- GET `/filesystems`, `/filesystems/default`, `/filesystems/system`, `/filesystems/{rid}`
- GET `/filesystems/enrollments/{rid}` (list), `/filesystems/enrollments/{rid}/default`
- PUT `/filesystems/by-id` (list of rids to map), `/filesystems/default/on-behalf-of`
- PUT `/filesystems/{rid}/mark-as-default`, `mark-as-non-default`; other PUT/POST actions return null
- GET `/filesystems/organizations/{orgRid}/marked-without-filesystem`: false

file system shape: `{ rid, name, enrollmentRid, owningOrganizations, isDefault, isSystem, markedForDeletion, createdAt }`.

## fossantir additions for admin screens

- GET `/organizations`, `/organizations/current`, `/organizations/{orgRid}`
- GET/PUT `/organizations/{orgRid}/settings` and `/settings`: settings object, PUT merges the body
- GET `/organizations/{orgRid}/users` and `/groups`
- GET `/users`, `/users/{idOrUsername}`, `/users/current`, `/groups`, `/groups/{id}`, `/groups/{id}/members`: backed by `store.principals`, `?query=` filters by name. lists are `{ users|groups, nextPageToken }`.

## setting card response fixes

application access reads `applicationSettings` with `flatMap` in `3c1220da...js:1:1608`. the workspace settings handler now returns an array. an empty array means there are no configured application overrides.

AIP visibility reads `response.enrollmentConfig.aipEnablementStatus` in `16343ac0...js:1:1998`. the language model handler now returns that wrapper with `ENABLED` and the requested enrollment rid.

the initialization errors came from missing endpoint configuration. `13c308d...js` module `686897` calls `fetchClient(..., "ummApi")` at import time, so a missing endpoint threw before the edge-settings loader could run, and later visibility checks reported a temporal dead zone error. the endpoints section below fixes this.

headless Playwright verification used `chromium.launch()` and port 5321. All Settings renders both AIP settings and Application access without the missing-config or `flatMap` errors. the focused contract tests and adjacent smoke tests pass, 21 tests total.

## service endpoints for enrollment extensions

the control-panel shell declares the services that extension visibility checks require in the `endpoints` map of its environment data, in `server/shells/control-panel.html`. each base is answered by a handler or by the catch-all stub:

- `ummApi` is `/control-panel/api`. the edge-settings loader calls `GET /control-panel/edge-settings` through it, which `control-panel.ts` already answers with `{ edgeModeEnabled: false }`. headless Playwright on `/workspace/control-panel/enrollment/{rid}/all-settings` shows `GET /control-panel/api/control-panel/edge-settings` returning 200, with no missing-endpoint or alias errors in the console. `server/test/control-panel-shell.test.ts` and `server/test/control-panel-endpoints.test.ts` pin the `ummApi` binding and the edge-settings response.
- `chat` is `/chat/api`, `gfisApi` is `/gfis/api`, `gaia` is `/gaia/api`, `cosmos` is `/cosmos/api`, `maverick` is `/maverick/api`, `videoApi` is `/video-api/api`, `polis` is `/polis/api` and `cerberus` is `/cerberus/api`.

without an entry, `getEndpointOrThrow` throws `Could not find endpoint that is expected to always exist`. extensions with a missing entry in `requiredServices` are hidden and logged as not discoverable.

`server/services/gfis.ts` answers the PACE and PGL application configs for the enrollment, because `pace-and-pgl` is visible only when `ri.appconfig..mt-pace.config` or `ri.appconfig..mt-pgl.config` reports `availability: "available"`:

- `GET /gfis/api/application/configs/custom/{config}/type/schema/scope` returns the JSON string `"ENROLLMENT"`, which the client compares with `!==`.
- `PUT /gfis/api/application/configs/custom/{config}/document/load` returns `{ documentId, metadata: { permissions } }` with `READ`, `WRITE`, `CREATE` and `MANAGE_SECURITY`. the client reads `metadata.permissions`.

every extension config below is served by `server/services/gfis.ts` through one shared handler, backed by `server/lib/app-config-store.ts`. each extension's client calls its own service prefix, so the handler is mounted on `/gfis/api`, `/artifacts/api`, `/chat/api`, `/chat-bridge/api`, `/cerberus/api`, `/cosmos/api`, `/gaia/api`, `/maverick/api`, `/polis/api`, `/tiles2/api` and `/video-api/api`. the config's scope comes from the `configs` table in the store and is the string the client compares in its visibility check:

- ENROLLMENT: `appconfig-mt-pace-config`, `appconfig-mt-pgl-config`.
- ORGANIZATION: `appconfig-browser-config`, `gotham-tagging-config`, `gotham-appbar-config`, `appconfig-scoped-titanium-config`, `appconfig-maverick-mt-config`, `appconfig-polis-config`, `appconfig-threedlandingapp-config`.
- NAMESPACE: `browser-app-config`, `appconfig-artifacts-fe-config`, `appconfig-tiles2-mt-config`, `appconfig-chat-bridge-config`, `appconfig-cerberus-mt-config`, `appconfig-cosmos-config`, `appconfig-gaia-mt-config` and its enhancements, ns and searchtemplate configs, `video-app-config`, `appconfig-chat-config`.

handled per config, all under `/application/configs/custom/{config}/`:

- `GET type/schema/scope` returns the scope string.
- `PUT document/load` takes `{ documentId, scope, version? }` and returns `{ documentId, content?, metadata: { locator: { documentId, scopeId, version? }, permissions } }`. a document with no revision has no `content`, which the UIs render as defaults. an unknown `version` is a 404 `ApplicationConfig:DocumentNotFound`.
- `PUT document` lists the stored document ids for the scope, as `{ documents: [{ locator, permissions }] }`.
- `PUT document/history` takes `{ documentId, scope, pageSize, startingAfterVersion }` and returns `{ history: [{ history: { version, author, timestamp, message? } }], pagingToken? }`, newest first.
- `PUT write` takes `{ intent: { updateDocument | createDocument }, scope, writePayload: { content, metadata: { message, ifLatestVersion } } }` and returns `{ history }`. a stale `ifLatestVersion` is a 409 `ApplicationConfig:VersionMismatch`, and a non-admin gets 403 `Default:PermissionDenied`.

revisions are kept per config, scope and document in the `app-config` / `documents` kv entry, so Save, History, Compare and Revert persist across restarts. admins get `READ`, `WRITE`, `CREATE` and `MANAGE_SECURITY`, everyone else gets `READ`. the extensions' visibility checks need `WRITE`.

`/artifacts/api/artifact/search` and `/artifacts/api/artifact/load_many` answer empty (`{ artifacts: [] }` and `{ artifacts: {} }`) so the Cerberus template sheet picker stops failing with `Failed to search sheets`.

the Chat extension is also gated by the feature flag `0575c5a9-e0a4-4ccc-a818-5b73e9a267f8` (`enableAppconfigChat`), so the shell's `enabledFeatureFlags` carries it.

`server/services/chat-bridge.ts` answers the chat bridge admin list calls used by the control panel. `PUT /chat-bridge/api/admin/bridge-accounts-v2`, `PUT /admin/gateways-v2` and `PUT /admin/list-gateways` return empty paged lists with `nextPageToken: null`; the create/update and delete calls keep in-memory arrays so a page can round-trip edits during one server run.

the app-level settings services also need a `compass` hierarchy answer for the space-scoped pages: `PUT /compass/api/hierarchy/v2/batch/namespaces` returned a 500 (`org` was not imported in `compass.ts`) and the space page logged `Error fetching space details`.

verified with headless Playwright on port 6260: All Settings lists AppBar, Browser, Cerberus, Chat, Gaia (two entries), Maverick, Polis, Tagging, Target Workbench (the cosmos config), Titanium and Video under Application Configuration. Browser, Tagging, AppBar, Titanium, Polis, Cerberus, Gaia, Chat and Target Workbench open and render their forms with no console errors. on Tagging, an override followed by Save writes version 1 and the History tab lists it with the author, time and message. the Maverick and Video setting pages show "An error occurred while loading these settings" because their page chunks (`59f40fe1...` and `c0e2353d...`) are in `docs/reference/unfetchable-chunks.json` and cannot be served.

## organization roles and grants

`server/services/_multipass-directory.ts` handles the directory requests after multipass checks authentication. `PUT /multipass/api/roles/v2/allRoleSets` returns `{ roleSets: { organization: roleSet } }`, filtered by `context` and `contexts`. the organization role set contains an Organization administrator role with Admin as its initial grantee. role objects include `canAssigns` and `trackedWorkflows` arrays. the Organization administrator role tracks the workflows defined in `server/services/_org-roles.ts`.

`PUT /multipass/api/organizations/role-grants` takes `{ organizationRid }` and returns `{ principals: { [roleId]: [{ principalId, principalType }] } }`. `/role-grants/update` applies per-role `principalsToAdd` and `principalsToRemove` lists. grants map to the `isAdmin` flag on users and are stored in postgres. `GET /multipass/api/roles/v2/all` returns `{ roles }`, and `/roles/v2/config` returns `{ workflows: { [id]: workflow } }` from the same module. each workflow has `id`, `name`, `contexts`, `operations`, `conjunctiveOperations`, `disjunctiveOperations`, `isDiscoverable`, `isEntitled` and `enablementStatus: { type: "enabled" }`. the client matches workflows to settings by operation names (`93288` `Y2` and `WF`), so a workflow without an `operations` array throws `Cannot read properties of undefined (reading 'every')` and the whole screen shows "An error occurred while loading these settings". that was the setting-card visibility error.

application-specific roles (control panel `org-admin`): `GET /control-panel/api/org-admin/admin-role?orgRid` returns `{ adminRoles: [{ adminRoleId, displayName, description, adminPermissions: [{ operation, displayName, description }], adminOperations: [{ operation }] }] }`. the seed has `control-panel-it-admin`, `license-manager-admin`, `magritte-admin` and `scheduler-admin`. `PUT /org-admin/admin-role/members` with `{ orgRid, adminRoleIds }` returns `{ principalsByAdminRoleId: { [id]: member[] } }`, and `GET`/`PUT /org-admin/admin-role/{id}/members-v2` read and replace the members (`{ type: "userId", userId: { id } }`). `PUT` needs an admin and returns 204. `control-panel-it-admin` starts with the active admins, and edits stay in memory until a restart.

verified with headless Playwright on port 5320. organization permissions renders the administrator role and its grant panel resolves Admin. the application-specific roles section lists four roles and the administrator role card expands to its workflows and settings. the setting-card error is fixed (see the workflow shape above). organization all-settings and enrollment all-settings render without console errors.

## settings authentication

`GET /control-panel/api/user-directory/user` returns JSON null because the local user is in the Stargate directory, not a legacy directory. the settings client checks this endpoint before `GetUserByAuthHeaderQuery`. an empty object incorrectly classified the user as legacy and repeatedly reloaded the page after its migration check. headless Chromium on port 5341 now renders the authentication panel without reloading or console errors.

## fossantir sections in the sidebar

admins get a "fossantir" group in the settings sidebar with Connections and Access, injected by `patches/control-panel-sections.js` (the sidebar list is compiled into the bundle, so it cannot come from the backend). selecting one adds `?fossantir=<name>` to the current control panel url and shows the Blueprint app in an iframe in place of the content pane, see `docs/apps/blueprint-apps.md`. the global workspace sidebar only has the Admin entry, which opens `/workspace/control-panel/enrollment/ri.control-panel.main.enrollment.fossantir/home`.

the model training runner setting lives in the fossantir group's AI models page, not in a native control panel screen, because the sidebar is compiled into the bundle. see `docs/self-hosting/ai-models.md`.

## enrollment permissions

`/enrollment/<id>/enrollment-permissions` loads its body from lazy chunk 85858 (`4473e878992f31114243125f18276edffb5693abfdf2215504459179e50b9ff4.js`, module `548509`, export `EnrollmentPermissions`). The original chunk is not in the corpus and the tenant answers 503 for it, so `patches/control-panel/85858.js` is a hand-written stand-in. `server/lib/control-panel-chunks.ts` aliases the hash to that file through `bundleAliases`. The stand-in copies the organization permissions page (module `524954` in chunk 59279) and reuses only modules that already ship in the bundles:

- store: `297820.p(enrollment)`, a singleton redux store seeded with the enrollment. Its thunk extras already include `enrollmentPermissionsService` (`706070.g` on `controlPanelApi`).
- loads: `752466.F` for workflows and the user, `581785.dt` for `getEnrollmentRoles` and `414852.Eo` for `getEnrollmentRoleGrantsV2`.
- writes: `581785.CT` creates a custom role, `MJ` updates it, `Qr` deletes it, and `414852.vv` (inside the shared grant editor) saves grants.
- ui:
  - the `158929.z` page frame
  - the `132494.R` role cards
  - the `680279.a` role dialog with `12196.e("ENROLLMENT", …)` workflows
  - the `562453.R` delete alert
- view-only mode is on when gatekeeper denies `control-panel:enrollment:edit-role-grants`. That op name is ours, because the bundles only name `view-role-grants` for enrollments. Both ops are admin operations in `gatekeeper.ts`.

The page has no admin-roles section and no feature callouts; those parts of the original are unknown. Replace the stand-in if the real chunk ever becomes fetchable.

The backend is `server/services/enrollment-permissions.ts` under `/control-panel/api/enrollment-permission/{enrollmentRid}/…`:

| method | path | shape |
| --- | --- | --- |
| GET | `roles` | `{roles:[{id, displayName, description, inheritsFrom, trackedWorkflows, changeSequenceNum, isDefault}]}` |
| GET | `role-grants-v2` | `{roleGrants:{roleId:[principal]}}`; principal is `{type:"user",user:{userId}}`, `{type:"group",group:{groupId}}` or `{type:"everyone",everyone:{}}` |
| GET | `role-grants` | v1 shape `{roleGrants:{roleId:[{principalId, principalType}]}}` |
| PUT | `role-grants-v2` / `role-grants` | `{changes:{roleId:{principalsToAdd, principalsToRemove}}}` → 204 |
| POST | `custom-roles` | `{displayName, description}` → `{createdRole}` |
| PUT | `custom-roles` | `{changes:[{roleId, changeSequenceNum, change:{type: updateName\|updateDescription\|enableWorkflow\|disableWorkflow\|deleteRole, …}}]}` → `{updatedRoles:{id:role}}` |

- default roles: `enrollment:administrator` (inherits the viewer role and tracks every enrollment workflow) and `enrollment:view-only-user`.
- the enrollment workflows live in `_org-roles.ts` `enrollmentWorkflows`, with context `ENROLLMENT`. They are served with the organization workflows from `/multipass/api/roles/v2/config`.
- until the first write, the administrator role is granted to active direct admins. After that, grants and custom roles persist in the kv row `enrollment-permissions/state`.
- writes need an admin; non-admins get 403, and an unknown enrollment rid returns 404.

A headless Chromium check showed the following, with no console errors and no 4xx:

- the page renders both default roles.
- a grant to the admin user saves and survives a reload.
- a custom role created with one workflow appears as a card.
- deleting that role removes the card.

Space permissions (lazy chunk 57827, `b517b07224d5bf141de3be6a903873d22e02ab39bdbb49368a490ec7ebef8121.js`) is missing in the same way and has no stand-in yet.

## contact information

`/enrollment/<id>/contact-information` keeps the Control Panel sidebar and header, but its body stays empty because lazy chunk 25139 (`eb9f9ce478bd9710bec0bc84e9d695f8c190a65f2f7db8c401862a01c1a7b73a.js`, referenced from the runtime map in `e43a5c1f...js`) returns 404. the chunk is absent from `bundles/frontend/` and listed in `docs/reference/unfetchable-chunks.json`. no backend request fires before the chunk load fails, so the page cannot be fixed server-side.

a 2026-11-26 headless Chromium crawl on port 6508, signed in through `POST /login/password` on a fresh database, followed every Control Panel link reachable from `/workspace/control-panel`: the enrollment list, home, all settings, approvals, approval policies, user directory, enrollment permissions, space management, and the organization permissions, roles, marking permissions and guest membership tabs. all of them rendered with no `[stub]` line, no failed request and no page error. the contact information chunk above was the only 404.

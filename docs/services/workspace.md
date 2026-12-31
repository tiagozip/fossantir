# workspace service

prefix `/workspace/api`, file `server/services/workspace.ts`.

`server/index.ts` serves the Compass shell html for `/workspace/<app>` navigations, but the branch that does so is guarded with `!path.startsWith("/workspace/api/")`, so `/workspace/api/...` requests fall through to `dispatch` and reach this service instead of getting an html page. A quick check: `GET /workspace/api/getAvailableLocales` returns `["en"]` with `content-type: application/json`, not shell html.

## endpoints

captured bodies reused (read from `server/captured/workspace/api/`):
- GET `/lifecycleStatusByApplication` returns `{ lifecycleStatusByApplication: { appId: stage } }`
- GET `/ams/metadataV2` returns `{ applicationMetadata: [...] }`, GET `/metadata` returns that array
- GET `/commands/load` returns `{ config: [...] }`, PUT `/commands/load/id` filters it by command identifiers, or returns all on an empty body

defaults:
- PUT `/userConfigurationSettings` merges the request into process-local settings and returns `{ settings, userId }`
- GET `/developerModeOptions` returns `{ developerModeEnabled, available, developerModePermitted, prPreviewPermitted }`, all false unless `FOSSANTIR_DEVELOPER_MODE=1`; PUT `/developerMode` stores the flag and `/preview/*` stores override maps, see `docs/apps/developer-settings-app.md`
- GET `/enabled-application-names` and `/disabled-application-routes` apply organization settings and application access grants to the application registry. The lifecycle map uses registered lifecycle statuses, with captured stages as defaults.
- GET `/configEnabledFeatureFlags` and `/featureFlagV2Info` use organization `FEATURE_FLAGS.featureFlags` overrides. `/enabledFeatureFlagV2Info` and `/evaluatedFeatureFlagInfo` apply the current user's stored choices.
- `/installedAssets` lists registered asset names (application ids by default); `/assetRoleInfo` groups optional registry `assetRoles` by asset name. `/athenaEnabled` checks for applications declaring the `ATHENA` environment; `/userHasAccessToAthenaApplications` also checks enablement and access.
- `/getAvailableLocales` uses `AVAILABLE_LOCALES.availableLocales`, defaulting to `["en"]`. `/getPageLocale` negotiates the request language against that list.
- `/pageEnvironmentData-v2` returns the shell environment with local endpoint URLs, application routes, disabled routes, branding, locales, feature flags and current developer mode. This is a single local deployment, not a per-release asset registry. `server/test/workspace.test.ts` mutates persisted application, locale and feature-flag configuration, then asserts those values in the response with developer mode enabled; the unresolved-endpoint operation trace records its Postgres and developer-mode state reads. The r16 router regression also replaces the persisted registry between requests and checks that routes change immediately and endpoint URLs follow the HTTPS request origin, including its port. The handler was already implemented; the unresolved-operation inventory is stale. The r17 regression also switches the persisted product between Gotham and Foundry and verifies `isAthenaEnabled` changes even when the registry has no ATHENA app, matching `/athenaEnabled`. Track and preview-session query parameters do not select separate release environments in this local deployment.
- GET `/developerModeOptions` returns `{ developerModeEnabled, available, developerModePermitted, prPreviewPermitted }`, all false for non-admins or if the stack opts out with `FOSSANTIR_DEVELOPER_MODE=0`; for administrators, PUT `/developerMode` stores the flag and `/preview/*` stores override maps, see `docs/apps/developer-settings-app.md`
- GET `/enabled-application-names` returns the keys of the lifecycle map, `/disabled-application-routes` returns `[]`, and `/configEnabledFeatureFlags` returns the same enabled flag ids exposed by the shell patches
- GET `/featureFlagV2Info`, `/enabledFeatureFlagV2Info` and `/evaluatedFeatureFlagInfo` return maps keyed by flag id; the evaluated map also carries `value`
- GET `/installedAssets` returns `{ installedAssets: [] }`, and `/assetRoleInfo` returns `{ assetRoleInfo: {}, assetRoles: [] }`
- GET `/athenaEnabled` and `/userHasAccessToAthenaApplications` return `false`, `/getAvailableLocales` returns `["en"]`, `/getPageLocale` returns `"en"`
- `/user-settings/get-toggleable-feature-flags` returns `[]`; track and feature-flag mutations under `/user-settings/*` persist in process-local state and return the stored state

user preferences (persisted in `kv` under `("workspace", "preferences")`, scoped per user):
- GET/POST/PUT/DELETE `/user-preferences` and `/user-preferences/v2` store `{ tablePreferences: [], ...body }` keyed by `currentUser().id`, while the `/global` variants store shared global preferences. The client reads `tablePreferences` from the v2 response.
- GET `/user-preferences/ping` returns `"pong"`, `/user-preferences/global/hasWritePermissions` returns `true`

recents (persisted in `kv` under `("workspace", "recently-viewed")`, scoped per user):
- GET `/user-history/recently-viewed` returns `[{ rid, lastViewed }]` for `currentUser().id`, from views recorded through POST `/user-history/recently-viewed/{rid}` and POST `/user-history/batch/recently-viewed` (array of rids). With no views it lists the datasets in the store. The bundles call this method on the compass base, so compass may want to own it instead.

## notes

favorites (`/favorites`, `/favorites-migrated`) belong to the compass service in the bundles, not here. They are covered by `server/services/compass.ts`: GET returns decorated favorited resources, POST/DELETE update favorites from RID arrays, and `/favorites-migrated` returns `true`. No captured bodies exist for `/developerModeOptions` or `/userConfigurationSettings`; the shapes come from the bundle call sites and are covered by `server/test/workspace.test.ts`.

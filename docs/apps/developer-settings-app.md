# developer-settings-app

`/workspace/developer` renders the native Developer settings page for signed-in administrators. Developer mode itself stays off until the user turns it on.

two things kept it blank or on "You don't have permissions to view this page":

- the shell's `<base href>` is `/workspace/developer/`, so the bare path now redirects to the trailing-slash form (`SLASH_ONLY_SHELLS` in `server/index.ts`).
- the app reads `GET /workspace/api/developerModeOptions` and shows the permission page unless `developerModePermitted` is true. it shows "Please enable developer mode" until the page environment has `isDeveloperModeEnabled` true.

developer mode lets a user point the client at other bundles and endpoints. permission comes from the signed-in account's effective administrator role, including organization administrator grants. the shared account menu checks GraphQL `globalPermissions.canUseDeveloperMode`, which uses the same check as the REST endpoints and shell. set `FOSSANTIR_DEVELOPER_MODE=0` to disable developer mode stack-wide. members and administrators on opted-out stacks get all four fields false from `/developerModeOptions` and see the permission message.

for permitted users (all state is per user and persists in postgres, kv namespace `developer-mode`, see `server/lib/developer-mode.ts`):

- GET `/workspace/api/developerModeOptions` returns `{ available, developerModeEnabled, developerModePermitted, prPreviewPermitted }`, all true except `developerModeEnabled`, which starts false.
- PUT `/workspace/api/developerMode` with `{ developerModeEnabled }` stores the flag. every shell is served with `isDeveloperModeEnabled` true while it is on, and the "Enable developer mode" button reloads the page into the settings view. enabling also calls `PUT /preview/preview-session-id` with `NO_ASSET_OVERRIDES`.
- every `/preview/*` route answers 403 when developer mode is not permitted.
- GET `/preview/metadata-v2` returns `{ previewOverrides, sessionIdToPreviewMetadata, localhostPreviewMetadata? }`. sessions unused for 7 days are pruned (the page says so).
- PUT `/preview/overrides-v2` replaces the given keys of `{ endpointOverrides, featureFlagOverrides, previewSettingOverrides }` (the client sends all three). shapes: `endpointOverrides[api] = { value: { type: "url", url }, isEnabled }`, `featureFlagOverrides[flagId] = { isEnabled }`, `previewSettingOverrides[key] = { jsonContent, isEnabled }`.
- PUT `/preview/commit-v3` (`previewManifestV1`, `previewManifestV3`, `previewMetadata`) creates a session with a random id, keeps its manifests and metadata, and makes it active. PUT `/preview/localhost-v3` stores the localhost manifests and `{ previewManifestUrl, previewManifestHash }` and activates `LOCALHOST`.
- PUT `/preview/preview-session-id` takes `{ previewSessionId: { type: "staticPreviewSessionId" | "uniquePreviewSessionId", ... } }`. `NO_ASSET_OVERRIDES` clears the active session, `LOCALHOST` or a known session id activates it.
- GET `/preview/manifest/{sessionId}` returns `{ assetConfigurationRoles, assetConfigurationsV3, previewOverrides }` from the stored manifests, which feeds the "View overrides" dialog.

what the overrides do: while developer mode is on, `applyDeveloperMode` rewrites the shell's page environment. enabled feature flag overrides are added to or removed from `enabledFeatureFlags`, enabled url endpoint overrides replace `endpoints[api]`, enabled settings overrides replace `settings[key]`, and a `<meta name="preview-session-id">` carries the active session id. with developer mode off, stored overrides are kept but not applied.

limits: the server stores commit and local previews but does not serve their assets. the preview manifests only drive the settings page, so activating a session does not load different bundles. the page's attempts to reach `https://localhost:9000` and `https://localhost:61816` fail, as they would without a dev server; they come from the client's own preview discovery.

browser check (2026-11-22, headless chromium): enable developer mode, add a flag override and save (PUT `/preview/overrides-v2`, persisted across reload), seeded commit session shows in the table as "add widget" with Active, "View overrides" lists the stored asset configuration, "Exit current preview" clears it. no `[stub]` lines, no page errors.

r12 browser recheck: with no environment opt-in, a signed-in administrator sees Home, Commit preview, Local preview, the account menu and the native Enable developer mode button. the bare-route sweep recorded zero console or page errors, chunk 404s, stubs and failed HTTP responses. clicking Enable and then saving a commit preview through the local API showed its stored title and Active status in the native Preview sessions table after reload. the enabled page still logs browser network errors when its localhost preview servers are absent; discovery targets `https://localhost:9000/registrations`, `https://localhost:9000/manifest.json` and `https://localhost:61816/manifest.v2.json`, not the fossantir origin.

tests: `server/test/developer-settings.test.ts` covers the redirect, default administrator permission, member denial, a persisted role grant taking effect in an existing session, the stack opt-out, enabling/disabling, and the preview and override handlers.

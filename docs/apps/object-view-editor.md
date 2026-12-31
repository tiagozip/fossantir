# object view editor

the editor takes an object type in its URL, such as `/workspace/object-view-editor/customers` or `/workspace/object-view-editor/orders`. the shell's `<base href>` is `/workspace/object-view-editor/` and the router uses it as its basename, so the server redirects the bare route without a trailing slash to the slash form. the client router has no `/` view and draws its own "Page not found" there, so `patches/object-view-editor-picker.js` overlays an object type picker on that path. it lists ontology object types, filters by name, and links to `/workspace/object-view-editor/<apiName>`. a 2026-11-24 headless check on port 6204 found the picker listing 20 types. filtering for "order" left one link, and clicking it opened the Order editor ("Object view Editing initial configuration") with no page error.

## backend contracts

`server/services/object-view-editor.ts` owns `/hubble-server/api/object-views` and replaces the former catch-all in `hubble.ts`.

- `POST /v8/configuration/has-permissions` returns `hasEditPermission` and `hasPublishPermission` maps keyed by the requested object type identifiers.
- `GET /profiles` returns a local analyst profile used by the default `general-view` tab association.
- `POST /v8/configuration/{objectTypeRid}/load-latest-saved-config` and `POST /v8/configuration/v2/{objectTypeRid}/{version}/load-config` return `{config: {configuration, versionMetadata}}`. configuration has `tabs`, `panels`, `objectSetPanels`, and view options. version metadata has `version`, `timestamp`, and `userId`.
- `POST /v8/configuration/v2/{objectTypeRid}/load-manifest` returns `{manifestPage: {entries, nextPageToken?}}`. each entry has `objectViewManifest` and `isCompatible`. publish metadata contains `publisherId`, `timestamp`, and `isRepublished`.
- `GET` and `PUT` on `/v8/configuration/v2/{objectTypeRid}/publish-by-default` read and update the boolean preference.
- `POST /v7/configuration/v2/{objectTypeRid}/compute-conflict` returns the `withoutChanges` union when the client knows the current history version. stale history returns a `withChanges` merge payload that keeps the latest saved config and overlays the edited config.
- `PUT /v8/configuration/v2/{objectTypeRid}/store-config` stores the complete v8 configuration and returns `{type: "success", success: {versionMetadata}}`. `parent` records the version the user edited, including an older version selected in History.
- `PUT /v8/configuration/v2/{objectTypeRid}/{version}/publish` and `/description` update a saved version.
- `PUT /v8/configuration/{objectTypeRid}/new-workshop-backed-tab` creates a Workshop resource under Home and returns a tab with `metadata.title` and a `module` content union.

versions, publish preferences, and created module resources are written atomically to `server/data/object-view-editor.json`. this file is ignored by git. `FOSSANTIR_OBJECT_VIEW_STATE` overrides its location for tests. branch identifiers separate histories, but complete branch merge semantics are not implemented.

`PinnedObjectQuery` now resolves the first actual object of the requested seeded type. the single-object-type action endpoint already returns dataset-backed actions as an array on main, so the port preserves it. Workshop's older `/modules/metadata` endpoint shares the v2 handler, and empty modules include `configuration.targetDeviceTypes`.

## verification

Playwright headless verification on port 5225 covered the customer and order editors, adding a Workshop tab, the Module, Visibility, Settings and Advanced panels, the parameter menu, changing the tab title, save and publish confirmation, History, opening an older version, Preview, creating a sidebar group, and the code editor. the customer tab was renamed to `Customer details` and saved as version 2. a server restart retained both versions, the title, and the module resource. History rendered Admin as the author.

screenshots from the run are `/tmp/object-view-editor-saved-history.png` and `/tmp/object-view-editor-restarted.png`. `bun test server/test/object-view-editor.test.ts` checks permissions, configuration round trips, stale history rejection, publishing, malformed configuration rejection, and persisted state. Biome checks pass for the new service and test.

## remaining gaps

see the Object view editor section of `todo.md`. Workshop widget authoring, moving module storage, profile administration, simultaneous writers, and republishing an older version have not been verified. a newly created Workshop module is empty until widgets are authored. no client bundle or HTML shell was changed.

## port verification on current main

ported the missing editor service, pinned-object lookup, Workshop metadata alias, and configuration tests from `swarm/object-view-editor`. main already supplied action arrays and Workshop target device types. permission checks still reject unknown object types, and their existing regression assertion now runs against the editor service.

`bun test server/test` passes 303 tests. `npx biome lint` on the six changed TypeScript files reports no errors and two existing warnings in `hubble.ts`. headless Playwright with `chromium.launch()` on port 5465 reproduced the failed configuration screen before the port. after the port, `/workspace/object-view-editor/customers` renders the customer preview, Tabs, Sidebar, Settings, History and Add tab controls. the null `toString` exception is gone and no new console errors appeared. the existing ActionsRuntime injection diagnostic and General View profile notice remain. the bare `/workspace/object-view-editor` renders only the workspace chrome because the client requires an object type. external browser requests were blocked and the server fetch fallback was disabled.

this port checked rendering and service configuration round trips. it did not repeat the earlier branch's full interactive save and restart workflow described above.

## re-port verification on port 5516

the re-port preserves main's newer GraphQL, Hubble and Workshop handlers and adds only the missing editor changes from `todo/port-object-view-editor`. the captured `ConfigurationServiceV8` contract in `c6f01f193e885f3d880631aadef9492884f440ffae2cf3cc2b73a7574bb9de21.js` confirms the load, store and Workshop tab routes. the resolved profiles stub item was removed from `todo.md`.

headless Playwright with `chromium.launch()` reproduced the failed configuration screen and null `toString` exception before the change. after restarting the server on port 5516, the customer preview and Tabs, Sidebar, Settings, History and Add tab controls render. no new console errors occurred. the existing ActionsRuntime diagnostic and General View profile notice remain recorded in `todo.md`. browser screenshots are `/tmp/fossantir-ove-port/before.png` and `/tmp/fossantir-ove-port/after.png`. this check did not repeat the full interactive authoring workflow.

`bun test server/test` passes all 339 tests after installing the existing server dependencies. the installed Bun could not read the existing lockfile version and rewrote it during installation; the original lockfile was restored. `npx biome lint` passes on all six changed TypeScript files with the same two existing Hubble warnings. the server used `PORT=5516`; no client bundles or captured HAR files were edited.

## open items on the editor

- `Pending injection Key{'@workshop/hubble-view//ActionsRuntime'}` still logs on `customers` and `orders`. CLIENT-ONLY, not fixable server-side. the token is injected by a connected component (`mapInjectToProps`) in the editor bundle `261ce13e2e7274eb54c1cbda725db047114525053c221d8cba9a23ba6de655e9.js`. that bundle also defines the binding, `this.bind(r_).toProvider(rO,this.provideActionsRuntime)`, inside an action module class, and the hubble-view runtime chunk `8d9da2bc936e6d49a81ffe845204dbe7ef4c8653f57af2f7fa20c50334f207ed.js` carries the equivalent `this.bind(W).toProvider(Y,this.provideActionsRuntime)`. the error means the editor container `aZ` never installs that action module; the editor shell never loads `8d9da2bc` either. no server response or bundle patch changes which modules the client container installs without also supplying `ActionsRuntimeLoader` and an action/object-set context the preview container does not have, so this needs a client module-install change. reconfirmed on port 6282 in headless chromium with the upstream chunk fetch disabled (`FOSSANTIR_FETCH_*` unset): the error is the only console error, no failed JS-chunk request accompanies it, the Customer preview renders, and the Add tab, Add widget, History, Preview and Editor controls are all present and interactive. the editor is fully usable without the binding.
- the `Cannot access selected profile ... redirected to the General View profile` notice was traced to the client reading profile ids from tab profile associations. the default customer and order configurations now include `general-view`, and `GET /profiles` returns a local analyst profile.

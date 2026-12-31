# module

Workshop runs at `/workspace/module` and uses `server/services/workshop.ts` under `/carbon-server/api`.

## contracts

- `POST /modules/v2` accepts `initialization.fromDefinitionV2`. definitions keep their component ids across reads. new modules retain main's `rowV1` layout and array of `targetDeviceTypes`.
- `PUT /modules/v3/{rid}` and `/modules/v4/{rid}` save immutable versions and return `{type: "success", success: {moduleVersion}}`. stale `expectedVersion` values return 409.
- `POST /modules/{rid}/versions/{version}/publish` selects the published snapshot. latest, published and explicit version reads select the corresponding snapshot. metadata history lists newest versions first.
- see `docs/apps/workshop.md` for branches, revert, duplicate, bulk update and publish, kiosk and editors.
- draft update and read return `{moduleDraft}` with `savedAt`, `savedBy`, metadata and definition. clear deletes the draft.
- writes contain raw widget configs. reads wrap each config as `{type: "noChange", noChange: {config}}` and supply `routeDefinition.routeParams` if absent.
- metadata titles use `{type: "static", static: "title"}`. the metadata batch response retains main's `moduleVersionRequested` field.

The local bundle `9b6b8ef82fa8cb57a8e62bdcbe10d77add7938b4d434a94bd3a26b28760ee784.js` declares the v4 update route and `fromDefinitionV2` union. `module-queries.json` and `module-fragments.json` contain the branch's extracted GraphQL definitions. fragment names use a `Module_` prefix to avoid collisions. the gateway retains main's hash lookup and dynamic query index, with module definitions available for name fallback. GraphQL completion preserves explicit nulls and main's `explicitNull` sentinel.

## port verification

The port retains main's editor response, module links, child-name validation, ontology interface map and aggregation accuracy. only missing behavior from `swarm/module` was applied. `docs/todo.md` had no module port item to delete.

Before the port, headless Playwright on port 5451 reproduced a v4 save returning `{}` and leaving the title and version unchanged. after the port, the save returned version `0.0.2`. the landing page rendered with no console errors. a saved module inside the demo project reopened in view mode and displayed `v0.0.2` without application exceptions. Chromium logged two unload permissions-policy violations in view mode. `bun test server/test` passed all 294 tests, and `npx biome lint` passed on the changed TypeScript and JSON files.

## boundaries

the landing page displays "Failed to load examples." for Marketplace references. collaboration is covered only by the editors presence API, branching and kiosk session contracts are covered by `server/test/module-branches.test.ts`, and browser verification reached only the landing and create dialog. custom widgets still have no manifest-backed update path, and the landing page's Recents/Favorites toggle was visible but its sorting and filtering controls were not traced in the browser or bundles, so those remain unverified. all browser requests were restricted to localhost and remote chunk fetching was disabled.

## re-port onto current main

main already preserves explicit null children and resolves workspace applications with favorites and route validation. this port keeps those implementations, the dynamic query index, existing hash lookups, and other services' fragments. it adds the missing module definitions, resource metadata, save handlers, version snapshots and drafts without duplicating declarations. `docs/todo.md` has no `todo/port-module` item to remove; the source branch's unresolved Module items are retained.

headless Playwright with `chromium.launch()` on port 5510 reproduced a v4 save returning `{}` with version `0.0.1` before the port. `scripts/module/verify.cjs` checks the save response and reopened version when `VERIFY_PORT=1`. the server uses `PORT=5510`. the full server suite passes 328 tests.

after the re-port, the browser save returns `{type: "success", success: {moduleVersion: "0.0.2"}}`, the latest read contains the updated title, and the view renders `v0.0.2`. the home has no console errors; the view has only the same two unload permissions-policy errors seen before the port. lint passes on all seven changed code and JSON files. the view's `POST /modules/{rid}/ontologyEntities/{version}` request is handled by `registerOntologyEntities` in `server/services/workshop.ts` and returns 200 with no `[stub]` log line.

## persistence

modules, version snapshots and drafts are stored in postgres (`workshop_modules`, `workshop_module_versions`, `workshop_module_drafts`, migration `075_workshop.sql`) and loaded at startup. creates, saves, publish, ontology entity registration and draft update and clear write through. `server/test/workshop-persistence.test.ts` restarts the server and checks that the latest and published versions, the version history, the draft and its clearing survive. a module saved in the browser at `v0.0.2` reopened after a restart still showed `v0.0.2`.

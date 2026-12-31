# ontology manager

## port from swarm/ontology

ported the missing changes onto current main. existing plural names, dataset column mappings, branch ids, geometry properties, search handlers and phonograph rid lookup remain intact. the manifests add 25 missing fragments and two missing queries without replacing existing definitions.

`server/services/ontology-metadata.ts` handles these manager requests:

- `POST /ontology/v2/load/all` returns an ontology-rid-keyed `ontologies` map. `POST /ontology/v2/load` returns the record directly. records include `currentSystemOntologyVersion`, mapping configurations, the permission model and admin configuration.
- `POST /organization/getSettings/user` returns `usage.usageEnabled`.
- `GET /ontology/featureConfigurations` returns the Gotham mapping flag.
- `GET /permissions/ontology/{rid}` and `PUT /permissions/objectTypes` or `/permissions/linkTypes` return manager permissions.
- `POST /entityMetadata/load` returns object and link metadata arrays with edit-resolution strategies.
- `POST /formatting/rulesets/loadRuleSets` returns an empty `ruleSets` map.
- `PUT /ontology/ontology/actionTypesForObjectTypes` returns both `actionTypes` and `actionTypeRidsByObjectTypeRid`. it accepts rid arrays and the existing version and branch maps.
- `PUT /schemamigrations/load/interfacetype/objecttype/statuses` returns an empty status array.
- entity and ontology modification-history requests return empty pages with null continuation tokens.

entity metadata includes `targetStorageBackend` as the `objectStorageV1` union. the client health loader reads its `type` discriminator for both objects and links. object datasources now include stable rids. phonograph table and object-type usage metadata include `editCount` and `editedProperties`.

the client contract is in `1e9366f6613818bca0ac1233a3f47aff1efac3287edc7edbbf6a826da7e3e47b.js`. its action lookup reads `actionTypeRidsByObjectTypeRid` and its startup reads `currentSystemOntologyVersion` and `usage.usageEnabled`.

## original branch verification

`bun test server/test` passes 285 tests. Biome lint passes for both services, the regression test and both manifests with a 2 MB file-size limit.

headless Playwright used `chromium.launch()` and port 5445. before the port, startup failed on `usageEnabled`. after obtaining the local session cookie through multipass, the manager opens without console errors. the home and object list produce no console or page errors in the final check. the object list shows Flight, Airport, Customer, Product, Order and Event, with counts of 3, 6, 15, 12, 24 and 24.

creation, edits, deletion and the property editor's Source tab were not verified in this port. the original branch reported gaps in these flows. no matching ontology-port item existed in `docs/todo.md` to remove.

## re-port onto current main

restored the missing entity metadata, datasource rids, object and link permissions, empty history pages, schema migration statuses, action lookup rid maps and phonograph usage fields. kept main's roles-enforced permission model, ontology permissions, action pagination, summary counts and eight object types. added only the missing fragment and two queries; the existing datasource fragment retains both contact fragments.

`bun test server/test` passes all 321 tests. `npx biome lint` passes for the two services, regression test and two manifests with a 3 MB file-size limit. the regression test now expects main's roles-enforced permission model.

headless Playwright used `chromium.launch()` on port 5506 with the authorized chunk loader enabled. authenticated home and object-list navigation render all eight object types without console or page errors. Flight detail reproduces the same contact display-name crash before and after the port at `1e9366f6...js:334:3901304`. the consumer sorts project contacts with `displayName.toLowerCase()`, but a display name is null. the dependency-service 404s were fixed later (see `docs/services/foundry-dependency-service.md`); the batch-stream 404s occurred before and after the port, with no new console errors. the contact crash and dependency 404 are recorded in `docs/todo.md`; saving and the existing wizard blockers remain unverified. there was no separate ontology re-port item in `docs/todo.md` to remove, and the existing sweep item remains unresolved.

## creation, edits, deletion, source tab and the new object type wizard (verified)

headless Playwright used `chromium.launch()` on port 6330. all six remaining gaps from the sweep item were driven end to end against a flights-backed object type and confirmed with page reloads after each save:

- **creation**: New → Object type opens a four-step wizard (Datasource → Metadata → Properties → Actions). Choosing "Use existing datasource" and picking the `flights` dataset through the resource picker (All projects → Demo Project → datasets → flights) works; the picker correctly lists dataset columns as candidate properties, and primary key / title property selection gates the Next button as expected. Create lands on a draft object type at a temporary `id-<uuid>` URL.
- **saving from the wizard**: the draft requires an explicit `Save` (top bar) followed by `Save to ontology…` and a confirmation dialog (`Save changes`). After confirming, the browser redirects to the permanent `/object-type/<ApiName>/overview` URL and a reload shows the new object type with its real RID, confirming the modify call landed in `server/services/ontology-metadata.ts`'s `/ontology/v2/modify` handler.
- **edits**: object type `Description` is a Blueprint `bp6-editable-text` field (not a plain `<input>`); editing it, tabbing out to commit, then Save → Save to ontology… → Save changes persists the change. Verified by reloading `/object-type/flights/overview` and seeing the updated description.
- **deletion**: Actions → Delete opens a confirmation dialog that requires checking an acknowledgement checkbox (click needs `{ force: true }` in Playwright because the Blueprint checkbox indicator intercepts pointer events) before the dialog's own `Delete` button enables. This also only stages a draft delete; the same Save → Save to ontology… → Save changes flow is required to commit it. After confirming, loading the object type's overview page returns "The object type was not found", confirming the delete landed.
- **property editor's Source tab**: loads without crashing now that `/data-health/api/monitoring/global/statuses` is implemented (see below). Shows source type (Datasource / User edits / Direct), backing datasource and backing column for a property backed by a dataset column.
- **wizard blockers**: "Use existing datasource" works end to end. "Continue with an empty datasource" is blocked: its folder picker needs client bundle chunk `f2f0e7c957f944bab57317f4cfa1f0be7f8ff5d1fca5ecd9fcef097537d1ae8e.js`, which 404s and is already listed in `docs/reference/unfetchable-chunks.json` as unfetchable from the real tenant. This is a client-bundle gap, not a server bug, and is not fixable without that chunk.

fixed bug: `POST /data-health/api/monitoring/global/statuses` was an unimplemented `{}` stub. The client's `fetchAllFailingMonitors`/`getGlobalMonitorStatuses` destructures `statusReports` from the response and crashed with `TypeError: n(...) is not iterable` whenever any ontology page that renders a property's Source tab (or anything else calling into data health) loaded. Fixed in `server/services/data-health.ts` by returning `{ statusReports: [], pageToken: null }`.

known, not server-fixable: a stackless `PAGEERROR "i"` fires repeatedly on object-type overview and properties-tab pages (observed both before and after the data-health fix); it does not block rendering or any of the flows above and the minified error object carries no message or stack to trace further. Two 404s are still unfixed and believed inherent to the synthetic `ri.ontology.main.direct-source.<objectType>` rids used for derived/geo-backed object types: `GET row-level-policy-service/api/datasets/ri.ontology.main.direct-source.flights` and `GET stream-catalog/api/catalog/streams/ri.ontology.main.direct-source.flights/branches/master/views/latest`, plus `POST foundry-stats/api/computed-stats-v2/get-v2` for the same direct-source rid. None of these three affect creation, edits, deletion, the Source tab or wizard saving.

## sweep fixes (r5)

headless Playwright on a fresh db, every route under `/workspace/ontology` (home, discover, proposals, history, each resource list, all nine `object-type/flights` tabs, overview of airports, tracked_assets, customers, orders, events) renders with no page errors and no `[stub]` log lines.

- **unhandled 404 on object type overview**: the datasources panel asks `stream-catalog` for the latest view of the derived `ri.ontology.main.direct-source.<id>` rid and `row-level-policy-service` for its policy. both returned 404 and the client rethrew a `ConjureError` as an uncaught page error. stream-catalog now answers 204 (no stream) and row-level-policy answers with an empty policy for direct source rids. covered by `server/test/streams.test.ts` and `server/test/row-level-policy-batch.test.ts`.
- **object views tab assertion**: `ObjectFromUrlParamQuery` is sent with `objectRid: ""` when no object is pinned. `defaultOrGlobalBranch.object` resolved to undefined, which the synthesizer filled with an `ObjectPrimaryKey` typename and made `assertNever` throw in `ef`/`et`. it now resolves to null. covered by `server/test/ontology-object-views.test.ts`.
- **stubs implemented**: `GET /objects-data-funnel/api/direct/write/{directSourceRid}/declared-schema` and `/schema` return the primary key column plus derived fields (route, location, boundary) of the object type; `POST /ontology-metadata/api/experimental/getObjectDbs` returns `{ objectDbs: [] }`.
- **contact display name**: the crash recorded earlier at `1e9366f6...js:334:3901304` (`nc4`, sorting project contacts with `displayName.toLowerCase()`) does not reproduce. the project point of contact is the current user and its `displayName` is always a non-empty string (`server/test/ontology-object-views.test.ts`). it would only fail for a principal whose display name is null.
- **discover page and data health**: discover renders the full manager home (object types, properties, link types, action types); the first-object empty state does not appear. `POST /data-health/api/monitoring/global/statuses` returns `{ statusReports: [], pageToken: null }` on app load and no `fetchAllFailingMonitors` error is thrown. `scripts/ontology/verify.ts` now asserts that (env `ORIGIN`, `COOKIE`).
- **action wizard `Primary keys not found in addObjectRule`**: fixed with a bundle alias in `server/index.ts`. the default `addObjectRule` is created with an empty `objectTypeId`, so the alias rewrites `1e9366f6...js` to skip the primary key lookup while the id is empty. a rule with a real object type still logs the error if its keys are missing. `server/test/bundle-alias.test.ts` runs the rewritten function against both cases.


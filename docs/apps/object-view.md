# object-view

## routes and local setup

`/workspace/object-view` and `/workspace/object-view/` now redirect server-side to `/workspace/object-view/ri.phonograph2-objects.main.object.customers.1` for Maya Okafor. the customer dataset is already registered by `registerExtraSeed()` before the server listens. query parameters survive the redirect; explicit object URLs are unchanged.

the bare route has no landing in the client. its router in bundle `ad199948` declares `/full`, `/panel`, `/panel/:objectRid`, `/fragment/:objectId/:tabId` and `/:objectId`, and `*` renders a `NonIdealState` titled "Invalid path". the server redirect lands on the supported `/:objectId` route without modifying the client.

on a fresh database in the r13 sweep on port 7404, the bare URL showed “Maya Okafor Customer Actions More Layout” with zero console or page errors, chunk 404s, stub calls, and failed HTTP responses. `scripts/shells/object-view-sweep.cjs` opens the bare route, changes the name with `POST /actions/api/actionsV2`, checks readback through Phonograph and the rendered heading through the bare route, then restores the original name and sweeps again. all three sweeps were clean. run it only on a disposable seeded instance, since it writes action history:

```sh
SWEEP_LOG=<server-log> node scripts/shells/object-view-sweep.cjs http://localhost:7404 sweep '<password>'
```

`server/test/object-view.test.ts` also verifies that a customer name edit is visible through Phonograph reads and action validation.

## responses corrected

- `POST /hubble-server/api/object-views/v8/configuration/has-permissions` returns `hasEditPermission` and `hasPublishPermission` maps keyed by requested object type IDs. known dataset types return true and unknown types return false.
- `PUT /ontology-metadata/api/ontology/ontology/actionTypesForObjectType` returns dataset-backed action definitions in `actionTypes`, with `nextPageToken`. requests identify the type by RID or ID.
- action definitions now include parameter RIDs, sections, form ordering, notifications and validation metadata. object-view uses these fields before it can render a form.
- `POST /actions/api/actions/bulk-validate` accepts the client's tagged object locators. parameter results include allowed-value unions, visibility and current-value prefills. the existing apply endpoint writes the modified dataset row.
- GraphQL `ActionTypeLayoutConfigurationQuery` resolves `actionTypeBranch.latest` with the form layout. the GraphQL validation response has no extra validation constraints; the Conjure validation and apply handlers still validate submissions.
- `PUT /object-set-service/api/aggregate-v2` returns typed double metrics and bucketed subaggregations with ordering, `maxBuckets`, value filters and null value buckets. see `docs/services/object-set-service.md`.
- GraphQL `ObjectSetObjectsQuery` resolves temporary object sets to paged object branches. a hash-specific query expansion includes the selected properties because the persisted `ObjectFragment` name also refers to a different fragment elsewhere in the corpus.
- the breadcrumb variant of GraphQL `ObjectTypeIconQuery` accepts `objectTypeId`. the persisted query with the same name expects a different variable, which previously produced a null icon and crashed linked-object navigation.
- object-set phrase filters now search property values, including filtered linked-object lists.

## port verification

ported the missing changes from `swarm/object-view` onto `origin/main`. main already returned typed aggregate-v2 metrics and editor permission maps, so the port keeps that aggregation implementation and checks permission requests against known dataset names. action discovery replaces the empty response instead of adding a second handler.

`bun test server/test` passes all 286 tests. `npx biome lint` on the six changed TypeScript files reports no errors, 25 warnings and two informational diagnostics.

headless Playwright on port 5446 renders Maya Okafor's properties and linked events, with two events and two orders. at that historical pass the bare `/workspace/object-view` route rendered "Invalid path" because it needed an object identifier; the r13 server redirect now resolves this. external browser requests were blocked and the server fetch fallback was disabled. a baseline run on the same port had no Actions menu. the ported view lists "Modify customers" and "Delete customers". both runs logged the same callback diagnostic, with no new console errors after the port.

## deletion, export and configured views

verified on port 6387 with headless `chromium.launch()`.

- deletion: the action layout query read `tableDisplayConfiguration.parameterColumnWidths` on a null value, so every action form (Delete and Modify) showed "Failed to load the action type". `actionTypeBranch.latest.tableDisplayConfiguration` now returns an object with `enableFileUpload`, `fitHorizontally`, `frozenColumnCount`, `parameterColumnWidths` and `rowHeightInLines`. after the fix, Actions > Delete events on `events.3` opens the form, Submit posts `POST /actions/api/actionsV2`, and the object view reloads with the row removed from the dataset. afterwards the events object set lists 23 rows without `events.3`, and opening `events.3` shows "Failed to load object".
- export: `More > Export as Excel` creates a temporary object set and posts `POST /phonograph2-export/api/export-object-set-to-excel-v2`, which previously fell through to `{}` and failed with `e.getReader is not a function`. `server/services/phonograph2-export.ts` now answers `check-export-object-set`, `check-export-object-set-v2`, `export-object-set-to-excel` and `export-object-set-to-excel-v2`. the v2 call resolves `temporaryObjectSetRid`, runs the object set, honours `columnOrder` (keyed by object type id, property ids or names) and `sort`, and returns an `.xlsx` built by `server/lib/xlsx.ts` (one sheet per object type, a header row, numeric cells for numeric properties, no dependencies). the browser reports "Download successful." and saves `object_explorer_download_<timestamp>.xlsx`.
- configured views: the bundle loads configuration with `POST /hubble-server/api/object-views/v8/configuration/v2/{objectTypeRid}/load-config`, which `object-view-editor.ts` serves. a stored configuration with two tabs (saved via `store-config`) renders both tab headers on `customers.1` and switching tabs works. the client also posts `.../load-conf` from a hubble prefetch; `object-view-editor.ts` now aliases it to the same latest-config response, so it no longer logs a `[stub]`.
- embedded panel routes: `/workspace/object-view/full`, `/panel`, `/panel/:objectRid` and `/fragment/:objectId/:tabId` each lazy-load a chunk that the corpus does not contain (webpack chunk ids 71565, 90523, 25065 and 11857; their content hashes are in no shard of `dist/`). they show the client's "An error occurred" boundary. those routes would need compatible replacement chunks; the standalone RID route does not load them.

## remaining coverage

embedded panel routes remain outside the standalone sweep. the `useEventCallback` diagnostic from earlier interactive checks was not a console error in the r12 first-load sweep.

object exports are served by `/phonograph2-export/api`, see `docs/services/phonograph2-export.md`. the download was verified from Object Explorer, not exercised from the object view itself.

## linked object types and datasources

- `LinkTypeSideFragment` is shared by several client bundles under the same name, and the stored text came from one of them. the object view needs `otherSide.objectTypeV2` to carry `propertiesV2`, and the stored text did not select it. `server/lib/gql-synth.ts` now adds `side`, `metadata` and `otherSide { metadata objectTypeV2 { ...LinkedObjectsSection_ObjectTypeFragment } }` to that fragment. the standard object view for `airports.JFK` renders its properties and linked `Flights` list again, where it previously threw `Cannot read properties of undefined (reading 'filter')`.
- `POST /ontology-metadata/api/ontology/ontology/load/datasources` returned `{}` arrays for every requested object type. the `type-rid` datasource lookup in the client then read `[0].rid` on an empty list. the response now carries the same `{rid, datasource: {type: "dataset", dataset: {datasetRid, branchId, propertyMapping}}}` entries that `bulkLoadEntities` already returned for `type-id` requests. this clears the `reading 'rid'` crash in the hubble current-object tracker and the `Failed to load Comments permissions` message for `ri.foundry.main.dataset.orders`.
- `GET /multipass/api/users/{userId}` fell through to `{}`. the comment entry reads `author.id`, so a comment author without an id threw from `SmartProfilePicture` on post. the route now returns the principal for the signed in user and for any seeded principal id. unknown ids return 404 so the client knows the user no longer exists.
- `GET /opus-server/api/graph/v2/pointer/object/{objectRid}` already returns `{graphPointers: [], nextPageToken: null}` on main. the earlier note that it had no handler is out of date.

verified on port 5304 with headless `chromium.launch()`: hubble exploration for `orders.20` opens the comments panel, posts a comment, and logs no `SmartProfilePicture` or comment permission errors. the standard view for `airports.JFK` renders. the customers graph view loads with no errors.

not reproduced: the `Cannot read properties of undefined (reading 'apiName')` crash on `customers.1` did not appear before or after the fragment change. the fragment now guarantees `otherSide.metadata.apiName` for every link side the object view selects.

tests: `server/test/phonograph2-export.test.ts` (xlsx export), `server/test/object-view.test.ts` (action layout), `server/test/link-side-metadata.test.ts` (shared fragment keeps linked properties), `server/test/multipass-directory.test.ts` (users by id), `server/test/ontology-datasources.test.ts` (type-rid and type-id datasources).

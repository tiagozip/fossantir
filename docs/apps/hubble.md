# hubble (`hubbleApi`, `/hubble-server/api`)

hubble-server is the object explorer backend. the conjure services found in the bundles are ExplorationService, VersionedObjectSetService, ObjectSetService, ObjectSetScrollService, ObjectSetAggregationService, ObjectSetSuggestService, SearchService and the `/object-views/...` configuration service. foundry's real lineage app is a different service, so the lineage graph here is a fossantir endpoint family under the same prefix.

request and response types are minified away in the bundles, so every body below is inferred. state (explorations, layouts, comparisons, configs, preferences, versioned object sets and Insight workbook stashes) is stored in the postgres `kv` table under namespace `hubble` and survives restarts.

## lineage (fossantir, built from the store)

| path | returns |
| --- | --- |
| `GET /lineage/graph` | `{ nodes, edges }` |
| `GET /lineage/nodes/{rid}` | one node |
| `GET /lineage/upstream/{rid}` | `{ root, nodes, edges }` of everything the dataset depends on |
| `GET /lineage/downstream/{rid}` | same, for dependents |
| `POST /lineage/batch` with `{ rids }` | map of rid to `{ upstream, downstream }` |

nodes are the store datasets (`flights`, `airports`) with `rid, name, type, parent, columns, rowCount, lastBuiltAt`. one edge, `airports -> flights`, kind `join`, label `flights.origin = airports.code`. edges are declared in `edgeDefs`.

## explorations

`POST /explorations/{vosRid}` and `/explorations/v2/{vosRid}` save, the `PUT` variants update, `POST .../getExploration/{vosRid}` reads (404 when unsaved). layouts live under `/layouts` (save, `PUT /{layoutRid}`, `get/{objectType}/{layoutRid}`, `getDefault/{objectType}`, `setDefault/{objectType}/{layoutRid}`, `hasGlobalWritePermissions`). comparisons under `/comparisons`. `configurations/get/{objectTypeRid}` and `modify/{objectTypeRid}` keep a per object type config. saved bodies are echoed back with a generated `rid`, `createdBy`, `createdAt` and `updatedAt`.

## object sets

`POST /versionedObjectSets` and `/versionedObjectSetsWithParent` return a new rid as a bare json string and set version "1". `latestVersion` get, put and bulk are supported. `/objectSets` create, temporary, get, delete and bulk get are stored. `objects`, `objectTypes`, `resultTypes`, `entities`, scroll, aggregate and suggest now use the seeded ontology datasets through the object-set service helpers.

## object views

`/object-views/v7/configuration/has-permissions` and its v8 equivalent return `hasEditPermission` and `hasPublishPermission` maps keyed by the requested object type ids. the local user receives `true` for seeded object types. the client indexes these maps with `orders`; a bare boolean fails. object-view rid, latest-version, pinned-object and managed-module routes return local values instead of empty placeholders.

## exploration config and preferences

`/explorations/configurations/get/{objectTypeRid}` has to return `explorationConfig` with `globalLayout`, `userLayout`, `contextSpecificLayout` and `layoutToUse`, all null by default. Without it the client throws inside `getDefaultLayout` and shows "Failed to load default layout". `/user-preferences`, `/user-preferences/v2` and `/user-preferences/global` return `{ tablePreferences: [] }` and keep what is posted in postgres.

verified with headless Playwright on port 5303 by opening order 20 from the orders exploration. editor and Comments permission errors disappeared with no new console errors. the actions form error described under "actions form" below has since been fixed.

## linked-object graph investigation

on port 5401, headless Playwright reproduced the standard customer view with properties and linked-object tables but no graph. the existing `useEventCallback` console error also occurs before any changes.

`ObjectViewFullVersionQuery` resolves `defaultOrGlobalBranch.objectType` to the gateway's `ObjectTypeBranch`, not its top-level `ObjectType`. that branch needs `objectViewConfiguration.objectViewConfiguration.latestPublishedVersion.id` with a nonzero version to select the custom full view. adding the field only to the top-level object type does not select it.

once selected, the client posts to `/object-views/v8/configuration/v2/{objectTypeRid}/load-config`. bundle `cb623a3f...js` deserializes `{ config: { configuration, versionMetadata, branchedObjectViewMetadata? }, runtimeVersion? }`. `configuration` contains `tabs`, `panels`, and `objectSetPanels` arrays. a tab has `id`, `metadata: { title }`, and `content: { type: "sectionList", sectionList: { sections, layout? } }`. sections contain `id`, `sectionType`, `configVersion`, `config`, and optional layout, sizing, and frame fields. the graph plugin declares one initial configuration version, numbered zero. its section v2 registration is a plugin API version, not configuration version two.

`GET /object-views/profiles` returns a local analyst profile. the default object-view configuration tabs use `general-view` in their profile associations, so the client can resolve the built-in General View path before section loading. bundle `2a9c1777...js:8:101645` calls `Promise.all` to load built-in sections, including the following assets:

| chunk | missing file |
| --- | --- |
| 41196 | `1bd1ae95ae1d6a8a528dfee32e1a9a7191f9c0b54c2125a71bbb2d913670fb82.js` |
| 61342 | `4515141ea63cb59aabedd28a9a97352ff02ec54f3af058536ac479936d5ffef0.js` |
| 32962 | `d116ddf63fac34860b29c443ec76823fc04afe48913242aa5333313e9c0b9d0f.js` |
| 27271 | `b6accd9041ed2e70c72e608e1b09e266f9777a48711add3dd421d493be0eea77.js` |
| 56527 | `a579f9d6030ed321ae2e746080ed611c633c146846a3698b59d78becf3d12400.js` |
| 44591 | `4260d346d0e1bac1ba3b9be0f8b55cbdfdf28aeb36371913ea01ac0c7b58811b.js` |
| 66017 | `fffab84c3cb2af73aebcd9941a63073705a53aabcc1457e5f668f0dcc01e208e.js` |
| 66017 CSS | `af97c20f21e9a13fc6dea972286de1aaf9236bdc71e811d88d49482eef7caddd.css` |

read-only queries across all 25 `dist/foundry-bundles-*.duckdb` shards found none of these hashes. the experimental server changes were reverted because enabling the custom view replaced working tables with "Failed to load tab". the graph's linked-object requests remain unverified. no bundles were changed or fetched.

## Insight workbook autosave

`POST /insight/workbook-stash/save` accepts `{ tabs, metadata, context }` and returns `{ locator }`. each tab retains its `workbookTabId`, name, analysis steps, layout configs and object-set reference. `POST /insight/workbook-stash/load` accepts `{ locator, callerBranch }` and returns those fields with creation metadata, `isCreator` and `isBranchMismatch`. stashes persist in the postgres `kv` table (`hubble/workbookStashes`). the existing object-set service persists the referenced sets separately.

the contract comes from `WorkbookStashService`, `yd`, `yM`, `wk` and `wj` in bundle `3f633391...js`. the client writes the locator into `workbookStashLocator` in the URL. save previously returned `{}`, which let the client display an autosave timestamp without a usable locator.

verified on port 5475 with headless Playwright. a Status filter matching `shipped` and a Quantity histogram reopen with three orders and correct labels, including after restarting the server. no new console errors appeared; Chromium still reports the existing unload-policy warning. `scripts/insight-check/browser.cjs` repeats creation, autosave and reopening against an already running server on port 5475. it requires Playwright, optionally located through `PLAYWRIGHT_MODULE`. workbook stash save, load, update, visibility, recents and drop operations persist locally. workbook publishing remains unimplemented.
## browser sweep, 2026-11-13

headless Playwright on port 5344 loaded the six object types at `/workspace/hubble`. opening flights rendered three results and its charts. the "No value" histogram count was wrong at that point and is fixed, see below. Chromium logged unload permissions-policy violations. no object creation or ontology edits were persisted in this sweep.
## graph asset loader recheck

`todo-ov-graph2` rechecked the customer view on port 5477 using `chromium.launch()`. customer 1 renders Maya Okafor and the linked orders and events, with the existing `useEventCallback` warning. `scripts/object-view/graph-check.ts` reproduces this baseline and blocks browser requests outside localhost.

all eight files above remain absent from the local bundle directory. the chunk fetch variables were unset in this session. the missing-chunk loader does not read a mirror: it runs curl against the configured origin through SSH using a remote token, then writes the response into `bundles/frontend/`. enabling it requires an exception to both the no-fetch and no-bundle-write instructions. the server ran with fetching disabled, and no service changes were retained. the orders and customers graph remains blocked and unverified.

## linked-object graphs on port 5518

orders and customers now publish configuration version 1 through `ObjectTypeBranch.objectViewConfiguration`. `POST /object-views/v8/configuration/v2/{objectTypeRid}/load-config` returns a section-list tab containing `hubble-graph-plugin` at configuration version zero. customers expand forward through `customer-orders` and `customer-events`; orders expand in reverse through `customer-orders` and `product-orders`. `GET /object-views/profiles` returns a local analyst profile, and the default tab includes `general-view` in its profile associations.

the eight assets listed in the earlier investigation are now present. headless Playwright verified customer 1 with orders 1 and 6 and events 1 and 2, and order 20 with customer 7 and product 3. the rendered graphs have four and two edges respectively. both pages have zero console errors and request no missing chunks. no assets were fetched or changed.

`scripts/object-view/graph3/check.cjs` runs against port 5626, blocks external requests and missing local assets, and records screenshots and request traces under `/tmp/graph3-*`. set `PLAYWRIGHT_MODULE` to an installed Playwright module, `VERIFY=1`, and `OBJECT=customers.1` or `OBJECT=orders.20`. set `RUN` to distinguish output files. the script checks the graph store's object identifiers and node positions as well as console errors.

rebasing onto the object-view editor routes moved the graph default into `server/services/object-view-editor.ts`. saved configurations take precedence over the graph default, and the editor retains its version history, publishing and persistence handlers.

## graph branch port verification

ported `cf162076` onto current main while retaining the newer GraphQL pinned object and editor persistence handlers. verification uses a separate PostgreSQL demo database because the shared database returned no customer 1. before the port, the standard customer view had no graph and crashed while reading a linked type metadata `apiName` at `3eb2eee3...js:1:87141`. the graph layout avoids that standard linked-object component; its error remains tracked separately.

headless Playwright on port 5626 verified customer 1 with five nodes and order 20 with three nodes, their positions and relation metadata, and zero console errors or missing assets. screenshots and response traces are under `/tmp/graph3-after.*` and `/tmp/graph3-orders.*`. all 355 server tests pass after installing the existing server lockfile dependencies. `npx biome lint` passes on all five changed code files.

## graph titles, histogram and actions form recheck

graph nodes show the object's title property, not its primary key. `POST /phonograph2/api/storage/load/objects` returns `title` from `titleFieldOf`, and the graph plugin reads it. canvas text captured through a `fillText` hook on customer 1 shows "Maya Okafor", "search", "page_view", "delivered" and "placed"; order 20 shows "SKU-2001" and "Sofia Duarte". `server/test/graph-titles.test.ts` pins this for customers, events and products.

the "No value" histogram count equals the number of empty cells: `events.customer_id` has 3 and the `not(hasProperty)` aggregate returns 3. `server/test/hubble-histogram.test.ts` covers it.

actions form: choosing Actions > Modify orders on an exploration object showed "Failed to load the action type". `ActionTypeLayoutConfigurationQuery` returned `tableDisplayConfiguration: null`, and the client reads `parameterColumnWidths` from it unconditionally (`l0` in bundle `2512cdfa...js`). `actionTypeBranch.latest` now returns `enableFileUpload`, `fitHorizontally`, `frozenColumnCount`, `parameterColumnWidths` and `rowHeightInLines`. headless Playwright on port 6357 opened the Modify orders form for order 1 with its seven parameters, submitted it, and `POST /actions/api/actionsV2` returned a success outcome. `server/test/object-view.test.ts` covers the query.

client-side errors that remain, all from unmodified bundles:

- `A callback created with useEventCallback was called during the initial render of a component` logs on explorations opened with `objectId` and on object views. the stack ends in the links objects table in bundle `3eb2eee3...js` (`useEffect` calling the `onSelectionChange` event callback before its parent's ref effect has run). no server response affects it.
- `Permissions policy violation: unload is not allowed` comes from `advertise` in bundle `d157a750...js`, which registers an `unload` listener, and headless Chromium blocks it.

`/object-set-service/api/scroll/*` (`initial`, `next`, `locators/*`) and `/object-set-service/api/suggest` are implemented in `server/services/object-set-service.ts` on top of `pageObjectSet` and `suggestObjectSet`, the same helpers the hubble-server `scroll`, `aggregate` and `suggest` branches use. `server/test/object-set-scroll-suggest.test.ts` covers them. no screen calls them, so they are verified by tests and curl only. a restart check on port 6360 confirmed explorations and stashes come back from postgres.

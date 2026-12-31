# marketplace

marketplace uses `/marketplace/api` and GraphQL at `/graphql-gateway/api/bulk`. the captured client contracts now include the store table, product search, product details, version history, installation lists, jobs and drafts. the added definitions come from the marketplace chunks and their fragment dependencies.

## data and response shapes

`server/services/marketplace-data.ts` holds one local store, Demo products, and two sample product records, Customer orders and Flight operations. these records describe the demo ontology but do not package its datasets or install resources yet. they are browser fixtures, not completed installable packages.

- `searchMarketplaceProducts` returns `values`, `nextPageToken`, `totalNumberOfResults` and `aggregates.marketplaceCounts`. each count has a `marketplace` object and `productCount`. filtering happens before counting and pagination. name sorting supports both directions.
- `marketplace(rid)` returns a `LocalMarketplace` with resource `metadata`, `storeMetadata`, and nested products. local store searches also return that store so the store filter can display it.
- products have a stable id, status, attributes, installation count and latest version. versions have localized title and description arrays, documentation, changelog, release channel, installation mode and Conjure shape maps. the sample shape maps are empty.
- `searchMarketplaceInstallationJobs` returns an empty page and `totalNumberOfJobs: 0`. `searchMarketplaceInstallationJobDrafts` returns an empty page. no job or draft writes are implemented.
- `POST /installation-app-service/{marketplaceRid}/blockSet/{productId}` returns `{ versions: [{ versionId, versionName }], nextPageToken }`. the client calls `versions.map`, so the previous `values` response failed.
- `GET /block-set-transport/permissions/user-upload-quota` returns `{ isUploadFromMarketplaceEnabled: false }`. binary import remains unavailable.
- `GET /installation-app-service/{marketplaceRid}/blockSet/version/{version}/attachments/{attachmentId}` and the `/use-cookie-auth` variant return a small PNG placeholder for known product versions. product cards and install draft summaries append `/use-cookie-auth` to thumbnail or documentation attachment paths.
- unknown stores, products and versions return null through GraphQL or a Conjure 404 through the version-list endpoint.

`completeField` now preserves explicit nulls, including child resolver nulls. previously a null thumbnail became an object with a null path and the client requested `/workspace/marketplace/null/use-cookie-auth`.

## browser checks

checked with one headless Playwright browser on port 5221:

- the home page lists Demo products with two products.
- product search for `flight` returns Flight operations.
- the store opens and displays both cards.
- Customer orders opens its overview, changelogs, installations and linked products tabs. the changelog displays the seeded version and text.
- the global Drafts, Installed and Jobs tabs render their empty states. the Installed page displays its filters.
- selecting a product opens the installation draft dialog and accepts an installation suffix.

screenshots were saved to `/tmp/marketplace-search.png`, `/tmp/marketplace-product.png` and `/tmp/marketplace-location-picker.png`. the location picker stays on loading placeholders, so no draft was created. product packaging, installation execution and upload are unfinished. see `todo.md`.

## port to current main

the port preserves current gateway resolvers and the explicit-null sentinel, merges missing query and fragment definitions, and adds the marketplace handlers and tests. main had no marketplace port item in `docs/todo.md` to remove. the remaining source-branch gaps are recorded there.

headless Playwright with `chromium.launch()` on port 5461 reproduced the home crash at `87060b49...js:2:509788`, where the client reads `searchMarketplaceProducts.aggregates.marketplaceCounts`. after the port, the home lists Demo products and two products. the store displays both product cards, and Customer orders opens its overview. all three pages have no console errors. the overview still reports that the fixture needs repackaging because it has no output resources. remote bundle fetching was disabled.

`bun test server/test` passed all 307 tests. `npx biome lint` passed for the changed TypeScript files.

## reference examples panel

the "Explore reference examples" card on `/workspace/map`, vertex, logic-app, module, builder and code-workspaces loads in two steps. `GetRemoteStoreRid` and `RecentInstallationsPopoverQuery` call `remoteMarketplace(remoteId)` and read `rid`. the card then runs `BrowseTemplatesViewQuery`, which is `searchMarketplaceProducts` filtered by that store rid and by splash page tags.

`server/services/marketplace-data.ts` resolves `remoteMarketplace` for `marketplace-aipnow-product-referenceresources-bundle` to a `RemoteMarketplace` store with three demo example products: supply chain starter, flight tracker starter and incident response starter. the same store also answers `marketplace(rid)`. the products appear in a search only when the filter names the remote store rid, so the demo store counts are unchanged. each product carries `SPLASH_PAGE` tags on both product attributes and latest-version attributes, and the search applies the `tags` clause, so each app lists only the examples tagged for it: map, vertex, logic, workshop, pipelineBuilder or codeWorkspaces. the Now app platform page selects `MarketplaceProduct.attributes.categorizedTagsV2` directly and calls array helpers on it, so remote product attributes must include the real array rather than relying on GraphQL synthesis.

verified in headless Playwright on all six pages: the card lists the three products and no request fails. the example cards have no thumbnails and open no installation flow.

## installing an example

the install dialog is `InstallViewQuery` plus `NewProjectInstallFormQuery`. it lists a namespace only when `Namespace.permissions.canInstallMarketplaceProduct` is true, the namespace `metadata.markings` holds an `OrganizationMarking` with `permissions.canUse`, and an ontology with `permissions.canInstallMarketplaceProduct` is attached to the namespace. the gateway namespace now supplies all three, so an admin can pick the Home space and the fossantir ontology. without them the dialog says "You do not have permission to install this product in any namespaces".

`POST /marketplace/api/block-set-installation/install` is implemented in `server/services/marketplace-install.ts`. the request carries the remote store rid and `blockSetVersionId`, which is why the remote example products use ids like `flight-tracker-starter-1`. the handler:

- creates a compass project under the requested space, named after the product, with a ` (2)` style suffix on a name clash
- clones the product's datasets (rows, branches, transactions, schemas) into it as `<project-slug>-<dataset>`, which makes them object types automatically
- creates a Vertex graph from `server/data/example-graph.json` and a Map from `server/data/example-map.json`
- records the installation in kv `marketplace-installs` and returns `{ result: { type: "jobSubmitted", jobSubmitted: { jobRid } } }`

the client then polls `GET /block-set-installation/jobs/{rid}`, `GET /block-set-installation/metadata/{rid}` and `POST /installation-app-service/installable/{store}/blockSet/version/batchGet`, all answered from the recorded installations, and the job is always `success`. `MarketplaceProduct.installationsV2` in the gateway lists the recorded installations with the project metadata.

the example map has two annotation layers in the Annotations group. "Airports" is a `textAnnotation` layer with 12 airports given as `{label, description, location: {latitude, longitude}}`. "Flights" is an `annotation` layer with 16 routes, each a GeoJSON `Feature` with a `LineString` between two airports. both layers need an entry in `styles.styles.default.layerStyles` with `layerSpecific.type: "annotation"` and a `{type: "layer", layer: id}` child in `layerGroups._ROOT_GROUP_ANNOTATION`, or the client skips them on load. these shapes were read from the map bundle's hydration code.

the example graph was saved from the Vertex client after adding all 16 objects of the demo `airports` type and running a Search Around for flights. the node and edge ids were then renamed to stable ones (`node-airport-JFK`, `edge-flight-1-origin`) and the airports were placed roughly by geography. nodes are `regeneratingNode` component roots backed by `object` backings on `ri.phonograph2-objects.main.object.airports.<code>`, edges are `regeneratingEdge` roots backed by the `flight-origin-airport` link. the graph points at the base demo ontology, not at the prefixed object types an install creates, because only the base types carry the link.

`scripts/marketplace/install-examples-check.mjs` installs the flight tracker starter over http, opens the new map and graph in Chromium and checks the layer and node panels. checked on 2026-11-26 on port 6410: the map draws the airports and flight lines, and the graph shows 16 airport nodes, 3 flight nodes and 3 edges, with no page errors.

not done: the installation name in the project's Marketplace installation field is blank.

The install dialog has an Ontology prefix field. In the install flow, the client serializes it as an `installPrefix` resolved input shape in `targetState.resolvedInputShapesV2`, not as a top-level ontology-prefix field. The server now reads that shape when present and names installed datasets/object types as `<install-prefix>-<dataset>`. Older or direct requests without the resolved shape still fall back to the new project slug.


## installation drafts and installed products

`marketplace-install.ts` now persists installations and job drafts (kv `marketplace-installs`, `marketplace-job-drafts`).

- `POST /block-set-installation/register` and `/installation-app-service/installations/v2/register` take `{ marketplaceRid, blockSetId, installLocation: { compass: { compassFolderRid } }, installationSuffix }` and return `{ installationRid }`. the installation is draft-only until its job draft is submitted.
- `/installation-job-draft` supports create, list, get (`unresolved`, `resolved`), update, `copy`, `submit` and `DELETE`. submitting turns the installations into installed products with a job.
- `GET /block-installation/v2/projects/{rid}/mutability-capabilities` returns `canSetProjectMutability`. the installable metadata carries `configurationItems`, `configurationGroups`, `tags`, `buildOption` and `recalledVersions`.
- `GET /compass/api/resources/{installationRid}` resolves an installation as a folder resource, which the draft delete dialog needs to list the installation that goes with the draft.
- flight operations now has output shapes, so its product page shows no incompatibility banner.
- GraphQL resolves `marketplaceProductInstallation`, installation search and count (`MARKETPLACE_PRODUCT_INSTALLATION`), draft lists, job lists and `deleteMarketplaceInstallationJobDraft`.

checked in headless Playwright against its own database. from the store, Create new installations, ticking Customer orders, Create installation job draft, then Select location with Demo Project, Search all projects and Marketplace Installs, then Create draft. the Drafts tab lists the draft, the Installed tab lists the installation, deleting the draft with its installation empties both, and the counts survive a reload. the install location must be a project other than the home project, because the client forbids installing into it.

unfixable from the server: the pages behind the draft, installation and job routes load chunks that the capture never fetched (the draft, deployed product and job pages), so after Create draft the client lands on the error page, and rows on the Installed page do not open. "Create new project" in the location picker is a no-op in the client.

## 2026-11-26 browser pass and home project fix

a headless Playwright pass on port 7138 opened the home, store, product, Manage drafts and Manage installed products pages. all of them load real data, and the server logged no `[stub]` call, so the screen is no longer a stub.

the location picker in the Create installation job draft dialog used to reject Demo Project with "Selecting home folder as the installation location is not allowed". the client runs `ProjectFolderSelectorValidationQuery` and refuses any location equal to `homeProject.rid` or under it. the gateway answered `homeProject` with the first project the user created, which is Demo Project. fossantir has no personal home projects, so `homeProject` now returns null. every bundle reads it as `homeProject?.rid`. `server/test/code-workspaces.test.ts` now expects null.

after the fix, picking Demo Project and pressing Create draft shows "Installation resource created" and navigates to the draft. the draft page then fails because chunks `bbb18c94`, `83496dfd`, `384808f7`, `e4c59aa6`, `66cab9ba` and `3596fae5` return 404. all six are in `docs/reference/unfetchable-chunks.json`.

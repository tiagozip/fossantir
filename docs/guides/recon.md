# recon

source: one browser capture of the aip home, compass and hubble. 325 requests, all same-origin.

## how the client is built

- bundler is rspack 1.4 (webpack-compatible), split into one jsonp runtime per app. globals look like `self.foundryCompassAppJsonpFunction`, `self.hubbleWebpackJsonp`, `self.foundryNarrativeAppJsonpFunction`.
- assets are content-addressed. every file is served from `/assets/content-addressable-storage/frontend/<sha256>.js` (or `.css`), and there's a parallel human-readable path `/assets/static/foundry-frontend-<app>/<version>/default/asset/<app>-app/<sha256>.js`. same bytes, two names.
- the shell is server-rendered html at `/workspace/<app>`. it carries everything the client needs in `<meta>` tags:
  - `x-workspace-application-entry-manifests`: the entry scripts/styles per app
  - `x-workspace-page-environment-data`: 178 backend endpoints, 78 app routes, 513 feature flags, settings
  - `x-workspace-supported-plugins-by-type`: for hubble this is 445KB, 198 plugins across 12 types (contour board plugins etc.)
- the chunk map lives in each app's runtime chunk, as `r.u=e=>({109:"<sha>",...})[e]+".js"`. that's how i can enumerate lazy chunks without loading the app.

## apps that exist (78 routes)

the ones that matter for "foundry for my datasets", with their route:

| app | route | what it is |
|---|---|---|
| compass | /workspace/compass | file browser, the home for datasets |
| dataset-app | /workspace/dataset | dataset preview, schema, details |
| contour-app | /workspace/contour-app | visual analysis over datasets |
| pipeline-builder | /workspace/builder | no-code transforms |
| authoring (code repos) | /workspace/code | code transforms |
| sql-studio-app | /workspace/sql-studio | sql over datasets |
| ontology | /workspace/ontology | object/link type manager |
| hubble | /workspace/hubble | object explorer |
| workshop-app | /workspace/module | app builder on objects |
| quiver, slate, logic-app, map, ml, model, ... | | the rest |

full list in [endpoints.json](../reference/endpoints.json).

## backend services (the real target)

the server side is what has to be reimplemented. the data plane, by endpoint:

- `/compass/api` compass, the resource/folder tree
- `/foundry-catalog/api` dataset catalog (branches, transactions, files)
- `/foundry-metadata/api` + `/foundry-schema-inference/api` schemas
- `/foundry-data-proxy/api` reads dataset file contents
- `/foundry-sql-server/api` sql over datasets
- `/contour/api` + `/contour-backend-multiplexer/api` contour analyses
- `/eddie/api` + `/eddie-logic-executor/api` pipeline builder logic
- `/ontology-metadata/api` object/link type definitions
- `/object-set-service/api` + `/phonograph2/api` object instances
- `/multipass/api` auth + `/multipass/api/authz` (gatekeeper) permissions
- `/magritte-coordinator/api` data connection/sync

178 endpoints total, so this is the whole platform. the dataset half (compass, catalog, metadata, data-proxy, sql-server) is a self-contained slice and the right first milestone.

## the bundle corpus

the full client is captured: 141,448 content-addressed bundles. every file is named by the sha256 of its own bytes, so it self-verifies. they ship as 61 gzipped, sharded duckdbs (3.3 GB in all) attached to the GitHub release `bundles-2026-11-21`, keyed on sha with `(sha, ext, kind, size, gz)`. `dist/manifest.json` lists each shard with its sha256, size and url. shards 0 to 27 hold the first 36,742 files. shards 28 to 60 hold the 104,706 files from the full fetch of 2026-11-21, packed with `scripts/pack-new-chunks.ts`. 5,578 more references return 503 on the tenant and could not be fetched; they are listed in `docs/reference/unfetchable-chunks.json`.

kinds, from a cheap content classifier: chunk 9,686, svg 2,073 (icon modules that export a base64 `data:image/svg+xml` uri), css 1,366, other 1,334, runtime 183 (the per-app webpack runtimes that hold the chunk maps), asset 171.

work from the duckdb, never from foundry. `bun scripts/unpack-duckdb.ts` reconstructs `bundles/frontend/` (gitignored) from the shards, and the dev server serves those. outside the 503 list there is nothing left to fetch.

# slate

service key `slateApi`, prefix `/slate/api`. implementation: `server/services/slate.ts`. static asset mapping: `server/lib/static-assets.ts`.

## boot

the captured shell lists its scripts and styles in the `x-workspace-entry-manifests` meta tag. each entry pairs a `staticUrl` under `/assets/static/foundry-frontend-slate-no-auth-slate-batch/6.558.12/default/asset/slate-frontend-bundle/` with a `casUrl` naming the content-addressed file. `buildStaticAssetMap` reads every captured shell at startup and maps each `staticUrl` to its `casUrl`. `route()` in `server/index.ts` uses that map, so `slate.js`, `slate.css` and the lazy chunks resolve to the bundles in `bundles/frontend`.

files that are not captured are fetched through the chunk relay when `FOSSANTIR_FETCH_HOST`, `FOSSANTIR_FETCH_ORIGIN` and `FOSSANTIR_FETCH_TOKEN_PATH` are set. the relay tries the content-addressed name first, then every static path that maps to it, and caches the bytes under `bundles/frontend/static/`. the relay sends `--compressed` because the origin gzips responses and the sha check runs on the decoded bytes.

## editor model

the editor needs a complete document body before it renders. `emptyDocumentBody()` in `server/services/slate.ts` returns `pages`, `routes`, `queries`, `partials` and a `model` with `canvas`, `customStylesheets`, `datasetInfos`, `events`, `folderGroups`, `foundryFunctionInfos`, `functionInfos`, `functionLibraries`, `objectContexts`, `objectSets`, `styles`, `toolbar` and `variables`. a missing field surfaces as `Cannot convert undefined or null to object` in `Object.keys`, or as `filter` and `map` errors on an undefined list.

## browser verification

on port 6290, headless Playwright from `/srv/fossantir/har/shim-swarm/tools/node_modules/playwright` logged in via `POST /login/password`, created a Slate document through `POST /slate/api/documents?documentName=...&permalink=...&documentVisibility=PUBLIC`, and opened `/workspace/slate/edit/app/{permalink}/home`. the editor renders the resource header, File and Help menus, version badge, top toolbar, Pages panel, Widgets panel, canvas and save state. the earlier boot `TypeError: e.slice is not a function` and post-render `Cannot read properties of null (reading 'includes')` were not reproduced after returning `current-users` as an array, exposing Slate documents as Compass resources, and adding empty `discoveredActions` arrays. the only remaining Slate bad response in this check was a missing optional SVG asset under the captured Slate static bundle.

## contracts found in the bundles

the current corpus contains Slate Conjure clients:

- `43b227119e906e1c00d3cc0cd55962258a09c0b2a4e214fa5ba302830fdfb084.js` contains `documentResourceService`. creation uses `POST /documents` with `documentName`, `parentRid`, `permalink` and `documentVisibility` query parameters, a JSON body, and a plain-text response. `GET /documents/{documentId}/permalink` also returns plain text. callers pass the resource's bare locator as `documentId`.
- `c3a03945b2e0ad60f7095822dce9d64fe2fddd0b519d607cf83706766bf7bbea.js` contains `permalinksResourceService`. `GET /permalinks/{permalink}` returns plain text. its caller accepts either a bare locator or a resource ID and converts the locator into `ri.slate.main.document.<id>`.

these bundles also declare document reads, writes, read-only reads and latest-version reads. their complete document payloads and execution behavior have not been established.

## implemented behavior

- `GET /slate/api`, `/health` and `/status` return `{ status: "HEALTHY" }`.
- `GET /users/me` returns the signed-in user with `ROLE_USER`, `ROLE_EDITOR` and `ROLE_WORKFLOW_CREATOR`, plus `ROLE_ADMIN` for admins. the client shows "Invalid access" without roles.
- `GET /config` returns `{ instance: "main" }`. the client builds document RIDs from this value and fails without it.
- `GET /templates` returns a non-empty template group with a blank application template and preview image at `/templates/custom-templates/image`. `GET /authless-mode` returns `false`, `GET /function-libraries/list` returns a seeded library entry, `GET /data-sources/{userId}` returns a seeded datasource entry, and `GET /current-users/{userId}` returns an array containing the signed-in user. the editor selector for the current editor group calls `.slice()` on this value.
- `GET` and `PUT /custom-resources/{name}` store text with a version counter. a PUT with a stale `version` returns 409 `Slate:CustomResourceVersionConflict`.
- `GET` and `PUT /application-user-storage/{documentId}` store per-document JSON. an empty record returns `favoritePageIds`, `recentPageIds` and `collapsedPanelIds` as arrays.
- Slate documents persist through the postgres-backed kv store under `slate/documents`. both metadata and the full editor body survive restart.
- `GET /documents/{id}` returns the document metadata plus its stored editor body, with `visibility`, `published`, `latestVersion`, `lastModifiedDate`, `rid`, `resourceId`, `locator`, `documentType`, `applicationType`, `path`, `branches`, `discoveredActions`, `operations`, `operationsCanWrite`, `operationsCanAdmin`, `alwaysPublishLatestVersion`, `publishedVersion`, `updatedBy` and the `x-slate-document-*` headers the editor reads.
- `PUT` and `PATCH /documents/{id}` persist body updates, metadata updates and visibility changes, and increment `latestVersion` when body-like fields change.
- `GET /documents/{id}/latestVersion` returns `{ version, name, lastModifiedDate }` with the same version headers. new documents start at version 1.
- `GET /documents`, `/applications`, `/v2`, `/documents/search` and `/documents/list` all return the same document summaries with `{ documents, nextPageToken: null }` for the paged routes.
- `POST /documents?documentName=...` reads the name, parent, permalink and `documentVisibility` query parameters and returns the new bare document ID as `text/plain`. duplicate permalinks return 409.
- the JSON creation interface without `documentName` remains available. it returns document metadata and an `application` summary.
- `GET /documents/{id}/permalink` returns the permalink as `text/plain`. both bare IDs and full resource IDs work.
- `GET /permalinks/{permalink}` returns the bare document ID as `text/plain`, or a Conjure-style 404 if it does not exist.
- document metadata includes `rid`, `permalink`, `name`, `description`, `parent`, `createdBy`, `createdAt`, `updatedAt`, `updatedBy`, `latestVersion`, `lastModifiedDate`, `visibility` and `published`.
- created Slate documents are mirrored into the shared resource store as `slate-document` resources so GraphQL resource-header queries can return a non-null `ResourceMetadata.path`. this prevents the workspace actions helper from calling `.includes()` on a null path.
- the document rename, deletion, versions and permissions handlers remain available.

## tests

`server/test/slate-boot.test.ts` covers the static asset map, the boot endpoints and the document body shape. `server/services/slate.test.ts` covers collection routes, rename, deletion, plain-text creation, both ID forms, permalink round trips and duplicate rejection.

## r5/slate-1 verification

headless Playwright on port 6290 verified the real editor route after creating a document through the same `POST /slate/api/documents?documentName=...&permalink=...&documentVisibility=PUBLIC` contract the bundle uses. the editor opened `/workspace/slate/edit/app/playwright-slate-1795509027667/home`, rendered the Pages, Widgets and Canvas panels, and showed the save state as `Saved`. server logs had no `[stub]` calls for Slate boot resources.

this check fixed the two scoped client shape gaps: `GET /current-users/{id}` is array-shaped for the current-editors selector, and Slate document resources now have GraphQL resource metadata with non-null paths and empty action lists for the workspace resource header.

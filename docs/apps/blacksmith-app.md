# blacksmith-app

`/workspace/blacksmith-app/` is Preparation (client entity `blacksmith-app`, bundle version 6.560.19), the "clean and format your data" app that the client marks as superseded by Pipeline Builder. `/blacksmith-app` is listed among the disabled routes in [endpoints.json](../reference/endpoints.json), so it has no row in [screen-coverage.md](../reference/screen-coverage.md), which covers enabled routes only.

## shell

`har/shells-new/blacksmith-app.html` is a captured "Permission denied" page, but its entry manifest is intact. `server/shells/blacksmith-app.html` was built from the map-layer-app template with that manifest: the 12 no-locale scripts, the two stylesheets (`1a857c0e…`, `dab96d5e…`), `<base href="/workspace/blacksmith-app/">` and the page-environment endpoints. the main chunk is `417625e9…js`. every hash exists in the shipped bundles.

## client routes

`/create`, `/create/fromDataset/:datasetRid/:datasetBranch?`, `/duplicate/fromSession/:sessionRid`, `/splash` and `/:sessionRid`. `/create` shows the "Select a dataset…" picker, which uses the Compass search that already works; `/splash` shows recents.

## endpoints

a preparation (`ri.blacksmith.main.document.*`) is a Compass resource of type `blacksmith-document` plus a "salt" session blob. the session blob is `{sessionRid, deltaRefRid, filterRefRid, …}`.

blobster (`server/services/blobster.ts`, blobs stored in the `blobster-salt` kv namespace):

- `POST /salt/autosave` and `POST /salt` take `rid`, `parent`, `filename` (plus `marking`, ignored) and the blob body. they create the resource under `parent`. a missing argument, a missing parent or an existing rid answers 400 `Blobster:InvalidSaltRequest`.
- `PUT /salt/{rid}` replaces the blob and bumps `updatedAt`; 404 for anything that is not a preparation.
- `GET /salt/{rid}/token` returns the blob, 404 when unknown.
- `POST /salt/duplicate?rid&parent&source&filename` copies the source blob under a new resource.

contour (`server/lib/contour-routes.ts`, the "path" service the client calls `analysisPathService`):

- `POST /refs/{rid}/{version}/create-from-ref-head` makes the filter ref. its only node is a starting board with `StartingBoardStateV4` and a `refIdentified` set description `{refRid, head, graphId}` that points at the source ref head. `StartingBoardStateV4` is the only starting state the Preparation client recognises, so dataset refs now use it too (they were `V1`).
- `POST /refs/{rid}/{version}/copy` clones a ref and `PUT /refs/{rid}/{version}/metadata/name/{name}` renames it. the version segment is now skipped when routing ref sub-paths.
- `POST /refs/{rid}/nodes/{node}/board-response-v2` shares the board-response code with the v3 route. every ref view now carries `graphId: {id}`, which the client reads on each board.
- `compute-from-board` accepts derived descriptions (`aggregate`, `limit`, `orderBy`, `selectColumns`) whose base is a `refIdentified` set. they are evaluated against the node being viewed. this is how the table and the row count load.

compass: `POST /resources/{rid}/touch` refreshes `updatedAt` (the editor calls it after every change).

gatekeeper: the owner and editors get `contour:read`/`contour:write` on a resource. the client reaches gatekeeper at `/multipass/api/authz`, not `/gatekeeper/api`. without these operations the edit page shows "This preparation is private / Request access".

graphql-gateway labels the type `BLACKSMITH_DOCUMENT` and opens `/workspace/blacksmith-app/{rid}`.

## verified

with Playwright on a private database: `/create/fromDataset/ri.foundry.main.dataset.flights` creates the preparation, navigates to `/workspace/blacksmith-app/{rid}` and renders the title, Table, Columns ("5 columns, 3 rows"), "Start with: flights", the actions list and the Share/Save as dataset toolbar, with no page errors, no console errors and no `[stub]` lines. applying "Remove duplicate rows" inserts a board (`POST …/nodes`, then `PUT …/state`) and the table reloads. `/create` opens the dataset picker and lists Demo Project, `/splash` renders, and `/duplicate/fromSession/{rid}` creates a copy (checkName, `salt/duplicate`, ref `copy`, rename, new filter ref) and opens it. `server/test/blacksmith-app.test.ts` covers the shell, the salt handlers, the contour routes, touch and the operations.

- "Normalize column names" works and correctly issues a `custom` board with `withReplacedColumns`. The contour engine unpacks `childSetDescription` and evaluates it.
- "Save as dataset" correctly opens the dialog and calls the Contour `saved-dataset` APIs which are fully implemented.
- "Convert to Pipeline Builder" opens the pipeline builder conversion modal correctly.
- "Share" opens the standard Compass Access panel properly.
- "Analyze" correctly navigates to the Contour application (`/workspace/contour-app/overview/create/fromRefHead/...`), opening the dataset context.
- `custom` boards whose child description is `withAddedColumns` now evaluate Contour expression ASTs for Preparation generated expressions. The supported AST covers column references, literals, casts, unary/binary operators, `IN`, `CASE`, common transform functions and aggregate window functions. `server/test/blacksmith-app.test.ts` proves a Blacksmith custom Add column board that concatenates `origin`/`dest` and computes numeric arithmetic from `delay_min`.

## not verified
- changes to a delta ref do not refresh the filter ref's cached starting set; the client re-fetches board responses so the table was right in the checks above, but a stale filter was not hunted down.

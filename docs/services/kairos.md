# KairosService

Mounted under `/ai-fde/api` via `server/services/kairos.ts`. Matrices are persisted in postgres through `persistentMap("kairos", "matrices")`.

- `PUT /create-matrix` creates a matrix with revision 1 from `{operation, security}` and returns `{id}`.
- `PUT /load-matrix` reads `{matrixGid}` and returns `{matrix, revisionId}`, or 404.
- `PUT /apply-matrix-operations` checks optional `baseRevisionId` (409 on conflict), applies `setMatrixState` and `setTitle` operations, increments `revisionId` and persists the updated matrix.
- `POST /copy-matrix` clones an existing matrix, applying an optional `title`, and returns `{id}`.
- `PUT /materialize` and `PUT /materialize-with-hash` evaluate the stored or supplied matrix; the hash variant adds a canonical SHA-256 `hash`.
- `PUT /materialize-object-set` evaluates the supplied object-set definition with `countExportObjects` from `server/services/object-set-service.ts`, returning `{objectSet, totalObjects, hash}`.

`createMatrix`, `loadMatrix` and `applyOperations` request and response fields (`id`, `matrixGid`, `matrix`, `revisionId`, `baseRevisionId` and `setMatrixState`) are read directly in the AI FDE bundle. The copy and materialize shapes are inferred because no caller beyond the Conjure client stub exists in the corpus and there is no captured response.

Test: `server/test/kairos-operations.test.ts` covers full matrix CRUD, revisions, copying, hashing and object-set evaluation.

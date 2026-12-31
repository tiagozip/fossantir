# foundryml

`foundryml` maps to `/foundry-ml/api` in `docs/reference/endpoints.json`. this branch now covers the import registration endpoints plus the minimal objective-library handlers the `ml` app needs to render `/workspace/ml/library`.

## endpoints

### objective library

- `POST /objectives/search/v1` returns `{searchLimitHit, objectiveRids}` from an in-memory objective list and applies a simple case-insensitive name filter from `text`.
- `POST /objectives/v1/objective/metadata` returns `{objectives}` with the fields the library list reads now: `objectiveRid`, `status` and `summary`.
- `POST /objectives/v1/create` creates an in-memory objective plus a companion Compass resource of type `modeling-objective`, then returns the new objective rid as a string.
- The four `/objectives/search/linked-objectives`, `/linked-resources`, `/objectives-linked-to-models` and PUT `/linked-models` searches traverse objective evaluation datasets and non-archived model submissions. They return matching objective IDs, resource IDs, a model-to-objectives map and submission records respectively. Their request and response envelopes are inferred; no captured responses are available. `server/test/foundryml-objective-search.test.ts` gives PUT `/linked-models` a focused router-level contract test: it creates submissions incrementally under two objectives, filters independently by two model RIDs, persists an archive transition in `foundryml`/`objective-engine`, and verifies the archived submission disappears. Tracing records compute and shared objective-engine memory reads.

### submission comments

`SubmissionCommentsService` now serves POST `/objective/{objectiveRid}/submission/{submissionRid}/comment` and GET `comments`, `comments-v2`, and `comments/count` under the same objective/submission path. It validates membership in the existing objective store and reuses the PostgreSQL-backed comments store. Comment bodies accept text or `{text, content, locator, context}` (preserving review context such as `reviewRid`); page offsets and next-page tokens select 50 comments at a time. `comments/count` returns `{locatorCounts: {[locator]: count}}`, because the submission page reads `locatorCounts[submissionRid]`. The v2 page reads `comments`, `totalCommentCount` and `resolvedReferences`; the v1 envelope is locally inferred, since no captured response exists. A user without access to the objective gets a 403 from every route. `server/test/submission-comments.test.ts` verifies persistence, isolation and read-back; operation traces show PostgreSQL writes and shared comment memory reads.

### external model import

- `GET /import/v1/environments` returns model type suggestions from registered trainer frameworks and model types recorded in imported `model_metadata.json` files. the client treats this response as an array, not a page; the exact upstream registry is not captured.
- `POST /import/v1/parent/{parentResourceRid}/file/{fileName}` accepts raw bytes, creates a dataset, master branch and committed snapshot transaction in the shared store, and returns `{datasetRid, transactionRid}`.
- `POST /import/v1/dataset/{datasetRid}/branch/{branchName}/file/{fileName}` accepts raw bytes for an existing dataset branch and returns the same identifiers after creating a committed snapshot transaction.
- `POST /import/v1/dataset/{datasetRid}/transaction/{transactionRid}/file/{fileName:.+}` writes the supplied metadata to `model_metadata.json` in the transaction, replacing an earlier copy and leaving the uploaded file alone, and returns an empty 204 response. filenames can contain slashes.
- `POST /import/v1/transforms/import` validates the source dataset and branch (404 with a service-qualified error name if either is missing), then creates an output dataset named `outputDatasetName` (falling back to `Imported {input name}`) parented next to the input dataset, with a committed master branch and a `model_metadata.json` file recording `importFunctionLocator`, `inputDatasetRid`, `inputDatasetBranch`, `transformParams` and `transformProfiles`. it returns `{outputDatasetRid}`. there is still no real model conversion or Spark/transform execution: this is a synchronous stand-in that always succeeds and never calls out to an execution environment.

unknown datasets, branches, parents and transactions return a Conjure-style 404 with `errorCode: NOT_FOUND` and a service-qualified error name. unmatched routes fall through.

## evidence and limits

`877d6f0f413e8efb0ebeb818ff3cf8571090095e4eadb3b3810b452945fa36d2.js` contains the import contracts. the ml app bundle issues `POST /foundry-ml/api/objectives/search/v1` on `/workspace/ml/library`, then resolves the returned rids through `POST /foundry-ml/api/objectives/v1/objective/metadata`; the create dialog calls `POST /foundry-ml/api/objectives/v1/create` and navigates with the returned rid.

the objective handlers here are only the library minimum. objective detail pages still depend on GraphQL `ModelingObjective` resources plus deployment and release endpoints such as `GET /deployment/catalog/v1/objective/{objectiveRid}/releases/tag/PRODUCTION/latest/v2`, which still fall through outside this pass.

the raw uploaded bytes are saved as a file in the shared `files` store, under `bytes` (Postgres `files.data`) when they are not UTF-8. `GET /foundry-data-proxy/api/dataproxy/datasets/{rid}/transactions/{txn}/{fileName}` and the branch and view routes return them byte for byte. uploaded metadata is registered as a JSON string file. this is an import registration port, with no model conversion or execution. no browser screen was verified.

the client only ever reaches `transforms/import` through the "transforms-model-uploader-1" upload handler, which is gated on `(0,en.aP)("foundryml").modelImportIdentifiers` (grouped by file extension) being non-empty. every captured shell HTML in `server/shells/` bakes in the same static `foundryml` settings blob (also present in `server/captured/workspace/{compass,narrative,hubble}.body`): `{"featureFlags":{"enableObjectives":false},"largeModelImportSupportedFormats":[],"modelImportSupportedFormats":[{"extension":"pmml",...}]}`. it has no `modelImportIdentifiers` key at all, so the uploader that calls `startTransformsModelImport` can never be selected by the real captured product config; only the pmml uploader (`importNewModel`, unaffected by this change) and the large-model uploader (also unreachable, since `largeModelImportSupportedFormats` is empty) are live. the endpoint is still implemented here because it is reachable directly over the API and the client contract (`5961fa34fce...js`, `877d6f0f41...js`, `dfdd79d2b7...js`) expects a real `outputDatasetRid` on success, not because any current screen renders a path to it.

## validation

- `bun test server/test/foundryml.test.ts`
- browser check on port 6375 with fetch disabled: `/workspace/ml/library` rendered `Model Library` instead of the old `Cannot read properties of undefined (reading 'map')` error after `searchObjectives` was implemented.
- the same browser session created a modeling objective through `POST /foundry-ml/api/objectives/v1/create`, then reloaded the library and kept the main panel mounted with the list and filter chrome.

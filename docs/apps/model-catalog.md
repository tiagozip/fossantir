# model-catalog

The Model Catalog app (`/workspace/model-catalog/`, client entity `aip-model-catalog-app`) renders its own home screen on the bare route. The 2026-11-27 recheck shows 94 provided models with availability, lifecycle, type and creator filters, and zero chunk 404s, console errors, page errors, failed requests or `[stub]` calls.

## Shell chunks

The app's own screen and tab code is in the corpus. The original 404s came from workspace chrome: chunks 86019 and 96855 (`NotificationListener`, `NotificationList`), 12877 (`AIPAssistWrapperInternal`, module 448872) and 63993 (`AipAssistRefactor`, module 930565). `scripts/shell-chunks/build-chunks.cjs model-catalog` rebuilds them from donor bundles, with the narrative app as the donor family and module 860364 standing in for 930565. The rebuilt files are `patches/model-catalog/*.js`, wired through `server/lib/shell-chunks.ts` and checked by `server/test/model-catalog-shell-chunks.test.ts`.

The builder reports 12 unresolved dependencies of 448872. Opening AIP Assist is not covered by the home-screen sweep.

## Real catalog handlers

- `POST /language-model-service/api/model-management/models`, `/models/view` and `/native-models` read the captured 94 built-in model catalog from `server/lib/models-94.json`, with configured provider models appended.
- GraphQL `ModelCatalogHomeQuery` and `ModelCatalogViewableModelsQuery` request `languageModelsV4` with `modelOrigins: [PALANTIR_PROVIDED]`. The handler filters by each model's origin before paginating, so registered provider models do not leak into the provided tab.
- The client supports `/workspace/model-catalog/home?tabId=registeredModel`. Its `RegisteredModelsQuery` requests `languageModelsV3(modelOrigins: [REGISTERED], pageSize: 25)`. The resolver reads the provider catalog persisted in Postgres, filters by origin and paginates with offset page tokens.
- Configured provider models also appear in `languageModelsV4` queries with `modelOrigins: [REGISTERED]`, with generic text/chat/vision input types.
- `PUT /language-model-service/api/llm/v3/completion/{model}` runs non-streaming completions through the configured provider. `/streamCompletionChunk` keeps the Conjure chunk array stream, and `/stream` returns raw text for AIP callers.

The registered query and its fragments are shipped in `bundles/frontend/0fd2ef90f2246a53de8cfd1e181c2b4a24518d7a322225e27430c09bc32ba2b9.js`. Earlier missing-tab-code claims were incorrect: those missing chunks belonged to shell chrome, not the registered models screen.

## Browser and test proof

On an isolated database, create a provider using authenticated `POST /fossantir/api/ai-models`, for example `{ "name": "Screen catalog proof", "type": "echo", "models": ["screen-local-a", "screen-local-b"] }`. The bare route still shows 94 provided models. Clicking Registered models opens the supported tab URL and displays `Registered Models (2)` with both names. The browser traces `RegisteredModelsQuery` and the two `RegisteredModelRowMarkingsQuery` requests; no stub, chunk failure or console/page error fires.

The supplied sweep passed for both `/workspace/model-catalog` and `/workspace/model-catalog/home?tabId=registeredModel` with zero errors and failed requests. `server/test/model-catalog-registered-models.test.ts` verifies persisted provider write/read/delete, both origins, pagination, and the combined catalog. `server/test/language-model-gateway.test.ts` verifies registered v4 results alongside the existing v2 selectors.

## Remaining scope

The registration workflow through Data Connection sources, individual registered model detail pages, comparison interactions and the AIP Assist panel were not verified in this pass. The home and registered list screens do not require a provider network connection; running a model still requires a configured execution provider.

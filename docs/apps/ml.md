# ml

the `ml` app is mounted at `/workspace/ml`.

## library route

`/workspace/ml/` redirects to `/workspace/ml/library` in the client bundle. the blank page on this branch was not caused by the shared missing shell chunks that still 503 in this corpus. the real crash was `POST /foundry-ml/api/objectives/search/v1` falling through to the global `{}` stub, so the client destructured `objectiveRids` from `{}` and then called `.map()` on `undefined`.

after implementing `ObjectiveSearchService.searchObjectives` and `ObjectiveService.getObjectivesMetadata`, the library route renders its real onboarding and filter UI. with no objectives stored it shows the empty library state; after creating an objective through `POST /foundry-ml/api/objectives/v1/create`, the library stays mounted and renders the objective list chrome instead of the old error screen.

## remaining limits

three lazy chunks in the shell are genuinely absent from the frontend corpus and unfetchable from the tenant in this checkout: chunk 1630 (`NotificationListener`), chunk 96855 (`NotificationList`) and chunk 92582 (`AipAssistRefactor` / `AIPAssistWrapperInternal`). they are shared shell chrome, not the blocker for the library route, and the app now renders despite them.

the objective detail route under `/workspace/ml/:objectiveRid` still depends on GraphQL `ModelingObjective` shapes and release/catalog endpoints that are not implemented here, so this pass only proves the library landing flow.

## validation

browser check on port 6375 with fetch disabled:

- `GET /workspace/ml/` redirected into `/workspace/ml/library` and rendered `Model Library` / `Explore modeling objectives` instead of a blank main area.
- no stubbed backend call remained on the empty-library load after `POST /foundry-ml/api/objectives/search/v1` was implemented.
- creating an objective through `POST /foundry-ml/api/objectives/v1/create` returned a real rid, and reloading `/workspace/ml/library` rendered the library list and filters instead of the prior `Cannot read properties of undefined (reading 'map')` crash.

recheck on port 6203 with fetch disabled, 2026-11-24:

- `/workspace/ml/library` rendered `Model Library`, `Explore modeling objectives` and `No objectives created yet`, with no `[stub]` lines.
- the bare `/workspace/ml` route still did not mount the main library view. it requested missing content-addressed chunks `d2e262b0674316a05944d319b049777c6dc9b8cd55483d1fb1d43fd3053e967c.js`, `8ad6a3f3edfdd6c3833046a2cbfa83a315b1ee7d758699225e8fa816eb4dc4f0.js` and `6426114a5a28c94531028eb2073a64e7e9b25577774ba674e3181474aa5592d0.js`, all listed in `docs/reference/unfetchable-chunks.json`, and only rendered the shell/sidebar.
- the server now answers `/workspace/ml` and `/workspace/ml/` with a 302 to `/workspace/ml/library`, so the client never takes the bare router path that needs the absent chunks. a 2026-11-26 Playwright chromium check on port 7009 showed both bare paths landing on `/workspace/ml/library` with `Model Library` rendered and no `[stub]` lines. the three chunks still 404 as lazy requests, which does not block the library view. `server/test/app-index-redirects.test.ts` covers the redirect.

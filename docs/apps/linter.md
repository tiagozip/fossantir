# linter-app-v2

route `/workspace/linter`, shell `server/shells/linter.html`, jsonp global `foundryLinterAppV2JsonpFunction`, runtime `21cd5370bec8ad27b67c841164b12f245ca6582d76a3f11367af7960d78b3f46.js`.

The landing page shows "Welcome to Linter", the Pipeline Resilience and Resource Savings entries and the Impact Tracking tab. Rules, recommendations and impact numbers come from `/linter/api`, handled by `server/services/linter.ts` on top of `server/lib/linter-store.ts`. The service note is [linter.md](../services/linter.md).

## shell chunks

The workspace chrome lazy-loads seven components whose chunks are not in the corpus. They are rebuilt by `scripts/shell-chunks/build-chunks.cjs linter` into `patches/linter/` and mapped in `server/lib/shell-chunks.ts`:

| entry module | export | chunk |
| --- | --- | --- |
| 107045 | `NotificationListener` | 86019 |
| 699779 | `NotificationList` | 86019 |
| 860364 | `AipAssistRefactor` | 76432 |
| 19 | `AIPAssistWrapperInternal` | 92582 |
| 922598 | `WalkthroughPanelWrapper` | 53707 |
| 234451 | `FavoriteSections` | 57735 |
| 981744 | `WalkthroughEntryInternal` | 54748 |

24719, 31290, 37312, 56022, 70153, 88525 and 96855 are other missing chunks in the same groups and are served as empty pushes so the load promises resolve. The donor family is `foundryHyperautoAppJsonpFunction`. Module 234451 is pinned to the `FavoriteSections` variant with `exportNames`, because the first donor variant exports only `b` and crashed the page with React error #306.

## sweep

On 2026-11-27, a fresh-database sweep of `/workspace/linter` reported 0 chunk 404s, 0 console or page errors, 0 failed requests and no `[stub]` calls. The landing page showed 6 Pipeline Resilience rules and 4 recommendations, and 5 Resource Savings rules and 2 recommendations. Opening Pipeline Resilience showed four recommendations for the seeded Products and Orders schedules; the recommendation search and stats responses contained those actual schedule RIDs and rule IDs. `scripts/shell-chunks/verify.cjs` also passed its Notifications and AIP Assist panel checks with no asset failures or errors.

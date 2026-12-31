# restricted-view

the shipped router mounts `/preview/:rvRid`, `/history/:rvRid`, `/health/:rvRid` and `/compare/:rvRid/branch/:globalBranchRid`. all four render with real data. its `/` route only renders the client's "Page not found", so the server redirects bare `/workspace/restricted-view` (with or without a trailing slash, preserving the query string) to `/workspace/restricted-view/preview/ri.gps.main.restricted-view.flights`. startup seeds that real restricted view over the flights dataset, which makes the bare application route useful without inventing a client-side landing page.

## r12 preview verification (2026-11-28)

Sweep bare `/workspace/restricted-view`; the server redirects to `/workspace/restricted-view/preview/ri.gps.main.restricted-view.flights`. A fresh r13 database at port 7402 swept the bare route twice: title "flights restricted view", 0 chunk 404s, 0 console errors, 0 failed requests and 0 stubs. The preceding r12 sweep of the canonical preview rendered the stored title, Preview/History/Health tabs and “Showing 3 rows 5 columns”, with zero chunk 404s, console errors, page errors, failed responses or stub calls. An additional browser assertion inspects the actual contour job response: columns are `flight_id`, `origin`, `dest`, `delay_min`, `date`, and origins are `JFK`, `SFO`, `BOS`.

The routed transaction metadata handler had regressed after adding explicit restricted-view transactions: the preview's backing catalog transaction returned 404. It now resolves committed transactions belonging to the view's backing dataset and selected branch, returning their stored timestamps and dataset creator. Unknown views, unknown transactions and transactions from another dataset return 404. Explicit restricted-view transactions still use their persisted metadata. No new chunks or seed resources were needed.

`server/test/restricted-view-preview.test.ts`: 11 passing tests, 70 assertions. The operation tracer records the preview metadata GET as status 200, `state: ["pg"]`, `mem: ["services/row-level-policy-service-api"]`. The canonical RID URL remains useful for direct links. The bare-route 302 passes a regression test, including both slash variants, query preservation and the target shell (10 tests, 51 assertions in `server/test/app-index-redirects.test.ts`). The shared Postgres checkpointer stalled temporarily before this worktree's fresh-db sweep; after it recovered the browser sweep and tests passed.

## browser check

a 2026-11-26 headless chromium pass on port 6505 logged in as an admin, created a view with `POST /row-level-policy-service/api/restricted-view/create` on `ri.foundry.main.dataset.flights`, attached the policy `{condition: {type: "not", not: {condition: {type: "true", true: {}}}}}` with `POST /row-level-policy-service/api/granular-permissions/resources/<rid>/operations/gps:view`, and created a global branch `rv-compare`. the results were:

- preview as the admin read "Showing 3 rows 5 columns", because admins bypass row policy.
- preview as a non-admin user read "Showing 0 rows 5 columns".
- history listed the committed transaction with its time, "Committed" and the user, next to the job summary.
- health showed the checks panel with "There are currently no configured checks".
- compare at `/compare/<rid>/branch/ri.global-branch.main.branch.rv-compare` showed base "main" against comparison "rv-compare", the policy rule groups on both sides and the marking changes.

no page reported a page error or a `[stub]` call. the shell still logs 404s for the notification and AIP Assist chunks listed in `docs/reference/unfetchable-chunks.json`, which only drops the bell and the assist panel.

## what makes each page render

- **the view is a Compass resource.** `registerRestrictedView` in `row-level-policy-service-api.ts` stores the view in the `row-level-policy-service/restricted-views` state map and pushes a resource of type `restricted-view`. its parent is `folderRid` or the dataset's parent. both `/row-level-policy-service/api/restricted-view/create` and `/restricted-view/create` in `restricted-view.ts` call it. writeback restricted views from `objects-writeback.ts` were already registered, as materialized dataset resources.
- **the resource branch is a `RestrictedViewBranch`.** the gateway answers `resourceMetadata.branch(branchName)` for any branch name with `schema`, `latestTransaction`, `hasTransaction`, `backingDataset`, `name`, `version`, `isSevered`, `assumedMarkings` and `globalBranch`, which is null on `master` and `{name}` elsewhere. compare reads the last five through `RebaseCompareDataQuery`.
- **row policy is evaluated in contour.** the preview table posts `compute-custom` with `descriptionToCompute: {type: "restrictedView"}`. `dataset-compute.ts` wraps that plan with `guardView` from `server/lib/rlp-eval.ts`, so the view's `gps:view` policy filters rows and masks columns for the caller. admins and users holding the bypass marking see every row. the REST `/restricted-view/views/<rid>/preview` route already used `guardView`.
- **history is paged.** `/restricted-view/views/<rid>/history` returns `{restrictedViewTransactionMetadatas, nextPageToken}` built from the backing dataset's committed transactions, newest first, with `startTime`, `finishTime`, `startUserId` and `state: {type: "committed"}`. `pageSize` and `pageToken` page it, and a `state` filter other than `committed` returns nothing. the old `values` key is kept.
- **global branch lookups are filtered.** `globalBranchesV2(filter: [{datasetBranchId: [...]}])` only returns branches whose name matches. before this, the client saw any global branch as the view's own branch and showed "This restricted view cannot be added to the branch". `globalBranch(rid)` returns `proposal: null`, since the client throws on an approval request without a status.
- **chunk 65939 is aliased to a patch.** it is the restricted-view build of module 497901 `ResourceTitleContainer`. `server/lib/restricted-view-chunks.ts` aliases `b53ee2ae….js` to `patches/restricted-view/65939.js`.
- **column metadata defaults to `typeclasses: []`**, because the client calls `typeclasses.some`.
sweep this route as `/workspace/restricted-view/preview/ri.gps.main.restricted-view.flights`. the server seeds that view over `ri.foundry.main.dataset.flights` on startup in `row-level-policy-service-api.ts` and registers it as a Compass resource next to the dataset.

a 2026-11-27 sweep on port 7422, repeated after the policy fix, rendered the "flights restricted view" header with Share, Preview, History, Health, Edit policy, Edit markings and SQL console, the about panel, and a table reading "Showing 3 rows 5 columns". it had 0 chunk 404s, 0 console errors, 0 page errors and no `[stub]` lines. the bare `/workspace/restricted-view` originally showed the client router's "Page not found"; the r13 redirect now opens the native preview.

## rebuilt chunks

`scripts/shell-chunks/build-chunks.cjs restricted-view` rebuilds five chunks the tenant could not serve, and `server/lib/shell-chunks.ts` aliases them:

- 96855 and 80138, the notification listener and list.
- 92582, AIP Assist.
- 99731 and 20592, the `GqlAboutTabContent` group (host module 79794). nothing in the corpus ships 79794, so the builder remaps it to the preview-app build of the same component, module 86093.

the donor about tab read its wizard SLS asset variables from its own externals module, so the page showed "Failed to load resource metadata" with `EPAGEENVIRONMENT03 No definition provided for required build time constant "__wizard_sls_asset_group__"`. the builder now points any `r(<id>),a="ERR_SLS_ASSET_EXTERNAL_SCRIPT_NOT_PROVIDED"` reference at the host app's own `window.__<app>AppSlsAssetVariables` module, 519676 for restricted-view.

## what makes the preview render

- **the view is a Compass resource.** `restricted-view/create` pushes a resource of type `restricted-view` into the store, so `resourceMetadata.path` and the header resolve. its parent is `folderRid` or the dataset's parent. views persist in the `row-level-policy-service/restricted-views` state map.
- **the resource branch is a `RestrictedViewBranch`.** `PreviewPageResourceQuery` reads `resourceMetadata.branch(branchName).branch`. the gateway returns a `RestrictedViewBranch` with `schema` (null when the backing dataset has no schema, which makes the client show "Schema not found"), `latestTransaction`, `hasTransaction`, `backingDatasetFallbackBranches: []` and `backingDataset` as the `CatalogDataset`. without it the client shows "Metadata not found".
- **chunk 65939 is aliased to a patch.** it is the restricted-view build of module 497901 `ResourceTitleContainer`. the tenant answers it with 503, and without it `lazy()` resolves to undefined and React throws #306. `server/lib/restricted-view-chunks.ts` aliases `b53ee2ae….js` to `patches/restricted-view/65939.js`, a copy of `patches/solution-design-resource-title.js` bound to `foundryRestrictedViewAppJsonpFunction`.
- **column metadata defaults to `typeclasses: []`.** the client reads `foundryColumnMetadata` through `getNamespacedDatasetViewMetadata` and calls `typeclasses.some`.
- **contour computes the table.** the preview posts `compute-custom` with `descriptionToCompute: {type: "restrictedView", restrictedViewRid, restrictedViewTransactionRid}`. `dataset-compute.ts` resolves the view to its backing dataset and branch. it then returns `columnTypes` with `customMetadata: {}`, which the table reads for `BUILDER_QUICK_PREVIEW_FOUNDRY_FIELD_SCHEMA_CUSTOM_METADATA_KEY`.
## policy conditions
- **contour computes the table.** the preview posts `compute-custom` with `descriptionToCompute: {type: "restrictedView", restrictedViewRid, restrictedViewTransactionRid}`. `dataset-compute.ts` resolves the view to its backing dataset and branch, applies the view policy through `guardView` before filtering, sorting and limiting, and executes the plan with the dataset policy too. column masking and the existing admin bypass are preserved. restricted-view jobs are bound to their requesting user so another user cannot read a cached privileged result. it returns `columnTypes` with `customMetadata: {}`, which the table reads for `BUILDER_QUICK_PREVIEW_FOUNDRY_FIELD_SCHEMA_CUSTOM_METADATA_KEY`.

an additional browser trace asserted the real table response has three rows, five columns and origins `JFK`, `SFO`, `BOS`. it observed `POST /contour/api/results/v3/owning-rid/ri.gps.main.restricted-view.flights/compute-custom` and `GET .../jobs/<id>` returning 200. on a cold restart this host can need more than the sweep's six-second wait to finish the GraphQL requests; an 18-second trace verified the completed table.

the client's policy editor only knows `and`, `or`, `not`, `comparison` and `true`. a `{type: "false"}` condition evaluates on the server but the editor shows "Unknown condition type encountered", so write "deny all" as `not(true)`.

## tests

`server/test/restricted-view-preview.test.ts` covers resource registration from both create routes, the `RestrictedViewBranch` query on main and on another branch, the contour description with and without a policy, history paging and the 65939 alias.
## gaps

- history, health and compare were not browser-checked.
- views created through `server/services/restricted-view.ts` (`/restricted-view/...`) or `objects-writeback.ts` are not registered as Compass resources.

`server/test/restricted-view-preview.test.ts` covers resource registration, the seeded view, the rebuilt chunk aliases, the `RestrictedViewBranch` query, the restricted-view contour description and the 65939 alias. the policy test writes a view policy through the granular-permissions handler, reads back one allowed row with a masked destination, verifies admins see all three rows, and verifies a second user cannot retrieve the first user's job. all seven tests pass.

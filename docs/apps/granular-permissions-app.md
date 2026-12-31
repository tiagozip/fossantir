# granular-permissions-app

`/workspace/granular-permissions-app` is the restricted view creation wizard. Both of its routes render on real handlers; the step past "choose location" is blocked by chunks the corpus does not carry.

## routes

The app router in `142b77ab927418e2d0c524f8b7f4f20a5306ae66d2a3fc8c87ff8b1d9386d8cc.js` mounts exactly two paths:

- `/restricted-view/create/:datasetRid`, the non-legacy `ComposePolicyPage` flow (3 steps)
- `/restricted-view/create-legacy/:datasetRid`, the legacy wizard (4 steps)

Any other subpath lands on the client's own not-found body.

## browser check

A Playwright chromium pass on 2026-11-24 against `http://127.0.0.1:6267` logged in through `POST /login/password` and opened both routes against `ri.foundry.main.dataset.flights`.

Before the fixes in this branch:

- the legacy route threw `TypeError: Cannot read properties of undefined (reading 'some')` while reading column metadata
- the non-legacy route rendered "No permissions to create restricted view"

After the fixes both routes render clean with zero page errors:

- legacy shows the four wizard steps ("Save as", "Compose a granular policy", "Review access requirements", "Summary") with Cancel and Create
- non-legacy shows the creation dialog with its three steps and the resolved input dataset card (`flights`, `/Home/Demo Project/datasets`)
- no `[stub]` lines are logged on either route

## fixes

### typeclasses is not optional

The legacy wizard calls `getNamespacedDatasetViewMetadata(rid, branch, "foundryColumnMetadata")` and then, for every returned column, does `t.typeclasses.some(...)` with no guard, to find the CBAC marking and mandatory marking columns. A column entry without `typeclasses` is a hard page error.

`server/services/foundry-metadata.ts` now normalises every `foundryColumnMetadata` entry to carry a `typeclasses` array, defaulting to `[]`. This applies to the namespace read, the whole-view read and `POST /metadata/batch/namespaced-dataset-view-metadatas`, and it covers columns that exist only in stored metadata as well as columns expanded from the schema.

### canCreateRestrictedView

The non-legacy `ComposePolicyPage` runs `DatasetQuery($datasetRid, $branch)` and gates the whole page on `catalogDataset.permissionsV2.canCreateRestrictedView`. The gateway's `CatalogDatasetPermissionsV2` node did not carry that field, so the client read `undefined` and rendered its "No permissions to create restricted view" non-ideal state.

`server/services/graphql-gateway.ts` now returns `canCreateRestrictedView: true` alongside the existing `canRunSqlQuery` and `canDeleteBranches`, matching how the rest of the gateway grants the single local admin every capability.

## remaining block

Both create flows stop at the "choose location" step, which opens the shared Compass save dialog. That dialog's chunk group is not in the corpus:

- chunk 24618 resolves to `80a3685e3a64a589ff13628ab74d6a4672a114185cafbb8041979a7590031d46.js` (missing)
- chunk 10523 resolves to `562c0f9a97725c929ddb8d0b0965d961294725ff39444947154a4f7ee503843b.js` (missing)
- chunk 19912 resolves to `e8a62ef1b448c1583afdd938e252ec49699d5acd0745be44567184f3f61e75bf.js` (missing), reached on the non-legacy route

All three are listed in `docs/reference/unfetchable-chunks.json`. The CSS halves of those chunks are present; only the JS halves are gone. The module ids they define (for example `938232:` for `ComposePolicyPage`) appear in no other app bundle, so there is no interchangeable build to substitute.

The observable symptom is that the dialog mounts with its header, the input dataset card and a disabled Continue, and then spins forever on the destination picker, because the picker component itself never loads. That is a corpus gap, not a server gap: no restricted-view or Compass request is left unanswered during the attempt.

## server scope

`server/services/restricted-view.ts` implements the full `RestrictedViewService` contract the app's bundle declares:

`createRestrictedView`, `updateRestrictedView`, `updateAssumedMarkings`, `rebaseRestrictedView`, `createRestrictedViewTransaction`, `getRestrictedViewMetadata`, `getRestrictedViewBranch`, `getRestrictedViewSchema`, `getRestrictedViewTransactionMetadata` and `getRestrictedViewHistory`.

`server/services/row-level-policy-service-api.ts` answers the `GranularPermissionsService` calls the wizard makes while loading: `getLatestPolicyVersion`, `getPolicy`, `hasOperation(s)`, `evaluatePolicy`, `writePolicy`, `clearPolicy` and the attribute batch get/set.

`server/test/granular-permissions-app.test.ts` covers the permission gate plus create, metadata, schema, paged history, transaction metadata, update, rebase and the 404s for an unknown dataset or view.

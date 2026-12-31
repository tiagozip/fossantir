# marketplace packaging app

`/workspace/dev-ops` opens the DevOps app, the Marketplace packaging shell. It lands on `/workspace/dev-ops/home` with the "Get started with a store" card, "Select store" and "Create store".

## missing chunks

The app's webpack runtime maps two chunk ids to files that are not in the corpus and are listed in `docs/reference/unfetchable-chunks.json`:

- `91423` = `4e929ef7a243e82daca05be23e1aa6290a52a4397a50adb222edcf6e7b2cf695.js`, part of the `NotificationListener` (module `107045`) and `NotificationList` (module `699779`) groups
- `92582` = `4f090527ec7c39031eb825c115012d7443ed214a78b582f374d1e81456342ba5.js`, part of the `AipAssistRefactor` (module `860364`) and `AIPAssistWrapperInternal` (module `19`) groups

`server/lib/dev-ops-chunks.ts` serves app-specific rebuilt chunks in `patches/dev-ops/`. The old compute-module aliases passed the landing sweep but crashed when Notifications opened with `ReferenceError: Cannot access 'rN' before initialization`. The rebuilt notification chunk mounts the Notifications panel. `server/test/dev-ops-chunks.test.ts` checks both files exist and register their chunk IDs in the correct webpack global.

## browser check

On 2026-11-27 `scripts/shells/sweep.cjs` against `/workspace/dev-ops` reported 0 chunk 404s, 0 console errors and no stubbed calls. The page title is "DevOps" and the text includes the app's own "Develop and deploy packages of data-backed workflows built in Foundry" landing. The Select store dialog opens and lists Demo products and a remote store, but both entries currently come from fixed GraphQL resolver data rather than persisted stores; the landing does not query store data until this dialog opens. Consequently the real-data requirement is not met. Selecting Demo products reaches `/workspace/dev-ops/store/ri.marketplace.main.marketplace.demo/products` but crashes; this deeper route is not covered by the clean landing sweep.

## backend status

The landing makes no stubbed requests. The Select store dialog uses `LocalMarketplacesQuery` and `RemoteMarketplacesQuery`, whose resolvers currently return fixed store records. The Create store dialog also requests missing JS chunks 95699 and 96401. Opening AIP Assist requests missing JS chunks 78555, 9363, 88525 and 28190 and CSS chunk 28190. Existing Marketplace packaging endpoints can build and persist manifests, but their products are not connected to this client store workflow.

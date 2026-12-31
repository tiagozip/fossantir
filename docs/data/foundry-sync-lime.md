# foundry sync lime

`foundrySyncLimeApi` maps to `/foundry-sync-lime/api` in `docs/reference/endpoints.json`.

the local JavaScript corpus has no matches for `foundrySyncLimeApi`, `foundrySyncLime`, `foundry-sync-lime`, `SyncLime`, `LimeService`, or `limeApi`. there are no matching captured responses. the workspace shells only advertise the endpoint mapping.

`TimeSeriesSyncServiceV3` belongs to `timeSeriesCatalogApi`, as its client binding in `0389a24c54b29930f90a2c12a9f3b3767133197e4ef1ccc5662237fbb06e905f.js` confirms. those routes are not mounted here.

the module registers the prefix and returns HTTP 404 with `errorCode: "NOT_FOUND"` and `errorName: "FoundrySyncLimeService:EndpointNotFound"` for unsupported requests. the error name is a local convention, not an extracted contract. requests outside the prefix fall through.

no resource handlers, writes, or pages have a verified contract in this corpus, so this module does not invent them. it does not read or modify the shared store. this is a registered compatibility boundary, not a completed functional port. a client call or contract is needed before implementing resource operations.

## scope

status: out of scope as an HTTP service. `foundry-sync-lime-2` appears in the client only as a job type label (`LIME_SYNC`) in a build job type enum. nothing calls `foundrySyncLimeApi`. there is no contract to recover, so the module stays a 404 boundary. the user-visible Lime feature is implemented, but it lives behind `/foundry-sync/api` -- see "where the lime UI actually lives" below.

re-verified against the full `bundles/frontend/` corpus: the only matches for `sync-lime`, `lime_sync` and `synclime` are the `LIME_SYNC` job-type label, a "RID of Lime-synced dataset" form placeholder and the shell endpoint mapping. a second pass over path literals (`rg -io '"/[^"]{0,80}lime[^"]{0,80}"'`), `bridge.call`, `endpointPath`, `serviceName` and `fetchClient` call sites found zero bindings pointing at the prefix. `server/test/batch-25.smoke.test.ts` and `server/test/foundry-sync-lime.test.ts` cover the 404 boundary.

## where the lime UI actually lives

the client does have a Lime surface, and it is served entirely by `/foundry-sync/api`, not by `/foundry-sync-lime/api`. the dataset app route `/workspace/dataset/{rid}` has a **Details -> Sync status** tab whose panel is defined in `982a3f82ad7b4c9a642bba2a8b1511eae31c9e293997e9ca61c45d8f5303c049.js` (CSS prefix `sy-single-dataset`). the panel renders one row per sync target returned by `SyncTargetService.getTargets` (`GET /foundry-sync/api/targets/info`), and the row switches to the "Sync to Lime (Elasticsearch)" renderer when `targetInfo.targetType` is `GL.LIME` (`"lime"`) or `GL.LIME_WORKER` (`"lime-worker"`). the target-type enum in that chunk is `LIME_WORKER="lime-worker"`, `LIME="lime"`, `PHONOGRAPH2="phonograph2-cache"`, `POSTGATE="jdbc"`, `MEZZANINE="mezz-worker"`; targets whose type is `PHONOGRAPH2` are filtered out of the list before rendering.

the lime row's own metadata loader, `getLimeSyncMetadata`, calls `sync2Service.getSyncsForDataset(rid)` (`GET /foundry-sync/api/sync2/dataset/{rid}/syncs`) and reads `syncState.syncProperties.syncSpec.configurations.syncType` and `.stableIndexName`. so every byte the Lime panel needs comes from the sync service. this module is not on the path at all.

## what the panel needs from `/foundry-sync/api`

`server/services/sync-service.ts` now serves this, and the panel renders against it:

- `GET /targets/info` returns a `lime-target` entry with `targetType: "lime"` alongside the existing REST demo target.
- syncs on that target carry `syncProperties.syncSpec.configurations` with `targetName`, `syncType: "lime"` and a `stableIndexName` of the form `ri.foundry-sync-lime.main.index.{dataset}-{branch}`. the normalizer fills these in for any sync written to the lime target, so a sync created through the UI comes back shaped correctly.
- every sync job carries `syncRecord.tableName`. the panel's state reducer dereferences `lastSuccessfulSync.syncRecord.tableName` unconditionally, so a job without `syncRecord` crashes the row.
- an `IDLE` sync must report a `lastSync` and a `lastSuccessfulSync`. the client's state machine maps `status: IDLE` with no `lastSync` and `autoSync: true` to `syncStage = UNKNOWN`, whose renderer is a bare `<Spinner>`, so the row spins forever. seeding a successful job from the dataset's latest committed transaction resolves to `SYNCED_LISTENING` ("Last synced ... No new transactions.").

## client-side bug: the index RID never renders

the lime row has an "// index RID" readout, and it stays empty no matter what the server returns. `getLimeSyncMetadata` builds a fresh key object and then matches it by reference:

```
o={datasetRid:t,branchId:n,targetName:a.targetName},s=await r.getSyncsForDataset(t),l=s.find(t=>t.syncKey===o)
```

`t.syncKey === o` compares a parsed response object against a freshly constructed literal, so it can never be true. `l` is always `undefined` and `syncType`/`stableIndexName` stay unset. this is a bug inside the unmodified client bundle, not something the backend can work around; the rest of the row renders correctly. note the surrounding panel does the same lookup properly elsewhere via a field-by-field comparison (`gs.Z(t.syncKey, n)`), which is what makes the identity check in this one function clearly unintentional.

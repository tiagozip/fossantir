# Marble layers

The `/layers/v1` operations under `/ai-fde/api` (also `/marble/api`) persist layer records through Postgres KV. Create returns `layerRid` from input `metadata`; get returns metadata, revision, synchronization and sublayer IDs. Update merges metadata and validates zoom bounds. Register-sync records the layer revision and timestamp, and sync-state reads it. Tiered-layer-update validates referenced layer IDs and rejects cycles; tiered-layer resolves a child's parent. Delete removes a layer and its parent relationships. The bundle's tile consumer reads `getLayer(...).metadata.layerMinimumZoom` and `layerMaximumZoom`; response envelopes beyond that are inferred because no capture exists.

`server/test/marble-layers.test.ts` verifies all eight operations through the `/ai-fde/api` router, including revision changes, per-layer sync registration, tier cycle rejection, and relationship cleanup on deletion.

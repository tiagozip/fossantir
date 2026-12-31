# MapLayerServiceV1

`/opus-server/api/map-layer/v1` creates, reads and replaces map layers. The definition is stored in Postgres KV and the corresponding Compass resource is flushed to Postgres on create and update, including the description. The request fields and client behavior are described in [map-layer-app.md](../apps/map-layer-app.md). `server/test/map-layer.test.ts` verifies the round trip and persisted resource metadata.

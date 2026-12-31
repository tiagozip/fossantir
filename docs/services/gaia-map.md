# Gaia maps

`GaiaMapService` at `/ai-fde/api/public` supports map creation, metadata updates, independent copy/clone and deletion, layer and annotation changes, artifact/object references, map links, read filters, slide previews, and single/bulk conversion to Opus maps. The client bundle calls these operations with JSON bodies and supplies map and slide IDs in the path for the three path-addressed calls. The client create call supplies `title`, `description`, `tags`, `layers`, `requiredSecurity` and `discretionarySecurity`.

Maps are persisted in the PostgreSQL `kv` namespace `gaia-map`; each map owns its layers, annotations and outgoing connections. Mutations require the creating user or an administrator. Copies deep-clone the content, but receive new IDs and owners. Conversions write `opus-map` definitions and Compass resources that the Opus map service can read, rendering any resolvable dataset sources through the map rendering engine. A folder supplied for conversion must exist and permit writes. No captured API response for this service exists locally; map and filter response envelopes are inferred from the bundle calls and the Opus map format.

`server/test/gaia-map.test.ts` exercises all 19 operations with read-after-write, authorization, validation, copy isolation and conversion through Opus. Traces show PostgreSQL reads or writes for each successful call.

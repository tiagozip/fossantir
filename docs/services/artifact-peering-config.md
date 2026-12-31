# Artifact peering configuration

`ArtifactPeeringConfigService` serves the two PUT operations under `/ai-fde/api/artifact-peer-config`. A configuration is keyed by relationship RID and a sorted, deduplicated producer set in the Postgres KV store. `set-artifact-peering-config` requires an administrator and persists either the nested `config` object or top-level configuration fields. `get-artifact-peering-config` returns the matching stored configuration, or an input-dependent disabled configuration when none exists.

The client bundle calls reads with `{ relationshipRid, producers }` and consumes `isArp`; there is no captured response. Additional configuration fields such as retention age are retained without imposing a guessed fixed schema. `server/test/artifact-peering-config.test.ts` verifies persistence, producer-order normalization, update, isolation, input validation and write authorization.

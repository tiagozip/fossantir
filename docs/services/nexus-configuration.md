# Nexus configuration

Eleven PUT operations under `/ai-fde/api/configuration` persist and retrieve the five configuration kinds in the existing PostgreSQL kv store. Setters accept `namespaceRid` and either the named configuration field or `config`; getters return that configuration. `resolve-config` assembles all five kinds with enrollment defaults overridden by namespace values. Writes require an administrator.

The bundle `28a80c6a…` establishes the methods and paths but contains no consumer calls or response schemas for these operations. No API capture exists. Payload envelopes and resolution precedence are local compatibility inferences, not captured contracts. Unknown configuration fields are preserved. `server/test/nexus-configuration.test.ts` covers all eleven operations with persisted readback, namespace isolation, overwrite, enrollment fallback, validation and administrator-only writes. The request and response envelopes remain inferred.

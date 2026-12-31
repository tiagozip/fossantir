# agent definitions

`/agent-engine/api/definitions` stores definitions and versioned agent specs in the agent-engine persistent maps. Definition and spec reads return the registered data; batch lookups omit missing entries. API names resolve within an ontology, and external runtime IDs resolve against definitions. Latest spec uses a semver range and returns the client union `spec` or `noSpecs`. Exact spec reads wrap the spec in `spec`.

Batch request and response fields are inferred: definitions use `rids`, specs use `specs` with `rid` and `version`, and external runtime resolution uses `externalRuntimeIds`. No captured response is available. Definition registration is currently the source of API name and external runtime ID mappings.

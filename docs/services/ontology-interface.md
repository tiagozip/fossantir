# Ontology interface

`server/services/ontology-interface.ts` implements the legacy `OntologyInterface` contract under `/ai-fde/api/ontology`.

The description, version, status, configuration, cache, export, type-selection, relevant-type, grouping, and entity-usage operations derive their results from the existing ontology metadata and ontology change stores. Selection requests filter by ids, RIDs, API names, and type ids rather than returning a fixed inventory. The two URI usage variants accept the same locally meaningful identifiers because the local ontology has no separate Gotham URI registry.

Ontology resources are stored in the Postgres `kv` table under the `ontology-interface` namespace. Create, update, deleted status, type filtering, user selection, jar listing, package status, export, and SHA-256 bundle generation all read that shared state. The `loadBytes=false` query strips the stored bytes from resource type results.

No captured response exists for these operations. Shapes follow the surviving Conjure client calls and the fields consumed by the frontend bundle, including `objectTypes`, `propertyTypes`, `linkTypes`, `objectTypeGroups`, `typeId`, and `displayName`.

`server/test/ontology-interface.test.ts` exercises every listed `OntologyInterface` operation. It mutates ontology definitions and stored resources, then asserts that status, configuration, caches, exports, usage checks, selectors, hashes, deletion, and package counts change with that shared state.

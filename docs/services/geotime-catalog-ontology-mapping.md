# GeotimeCatalogOntologyMappingService

`PUT /ai-fde/api/ontology-mapping/object-types` accepts `mappingRequests` with `objectTypeRid` fields and returns ordered `mappings` results. The handler reuses `objectTypeDefs` and the resource store, checks dataset and namespace visibility, and loads matching integration `interfaceMapping.propertyMappings` from PostgreSQL.

Missing object types and inaccessible or missing backing datasets produce failure union entries. Successful entries contain `success.mappings`, with integration rid and property mappings. This response shape is inferred from client union usage; no API capture exists locally.

The ontology-mapping test in `server/test/geotime-catalog.test.ts` creates an object type over a seeded dataset, registers an integration, checks ordered failure/success results and exact property mappings, deletes the integration and verifies that the mappings become empty. Traced requests show PostgreSQL state.

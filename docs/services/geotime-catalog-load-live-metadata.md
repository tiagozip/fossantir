# GeotimeCatalogLoadLiveMetadataService

These `/ai-fde/api` `PUT` operations read the PostgreSQL catalog shared with [GeotimeCatalogService](geotime-catalog.md):

- `/v1/load/schema` reads one observation schema by `schemaId` and `namespace`.
- `/v1/load/schemas/all`, `/v1/load/schemas-for-namespaces`, and `/v1/load/schemas-for-integration-rids` return schemas indexed by namespace and schema id. The last derives schema ids from integration observation spec ids.
- `/v1/load/integrations` and `/v2/load/integrations` return a namespace's integration map and a numeric pagination token. `pageSize` is optional and capped at 500.
- `/v1/load/integrationsBySourceSystemIds` and `/v2/load/integrationsBySourceSystemIds` filter on `sourceSystemIds` and optionally `namespace`.
- `/v1/load/integrations-for-integration-rids` and `/v1/load/namespaces-for-integration-rids` return maps keyed by integration rid.

The client explicitly uses `namespace`, `pageToken`, `integrations`, `nextPage` and `schemas[namespace][id]`; the remaining shapes are inferred because no captured body is available. Unauthorized namespace rows are filtered. The service stores catalog metadata only, not observations.

`server/test/geotime-catalog.test.ts` registers metadata and checks all ten operations against it; traced calls touch PostgreSQL.

# Object set suggestions

`PUT /ai-fde/api/suggest` implements `ObjectSetSuggestService.suggest`. It evaluates the supplied object set with the shared PostgreSQL-backed object store and returns distinct matching object titles and property values as `{suggestions}`. The optional query filters values case-insensitively and `pageSize` limits results. The response shape is inferred from the client bundle; no captured body exists. `server/test/ops-056-suggest.test.ts` verifies that results change with the query and come from seeded order rows.

# tiles-mt-config

`TilesMtConfigAppConfigService` serves namespace-scoped tile configuration documents under `/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config` via `server/services/gfis.ts` and `server/lib/app-config-store.ts`.

## operations

- `GET /type/schema/scope` returns `"NAMESPACE"`.
- `GET /type/schema` returns the JSON schema with `sources`, `discoverySources`, `authProfiles` and `s3Clients`.
- `PUT /document` and `PUT /document/full` list scoped document locators or full contents with `pageSize` and `pagingToken`.
- `PUT /document/load`, `GET /document/{documentId}` and `GET /document/{documentId}/{version}` load the latest or versioned document revision.
- `PUT /document/history` and `GET /document/{documentId}/history` return paged revision history.
- `PUT /write`, `PUT /import-marketplace-payload` and `PUT /reset` persist admin-only revisions in Postgres with optimistic `ifLatestVersion` conflict checks.
- `PUT /validate` and `PUT /validate-content` validate document payloads against the schema.

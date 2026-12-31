# Scoped Pace application configuration

All 14 `ScopedPaceAppConfigAppConfigService` operations are implemented at `/ai-fde/api/application/configs/custom/appconfig-mt-pace-config` by `server/services/ai-fde-app-config.ts`.

The client bridge in bundles `baefbbbb…` and `aafa17d1…` establishes the methods, paths, list query parameters, and history parameters. The control-panel reader writes `intent.updateDocument`, `scope`, and `writePayload: {content, metadata: {message, ifLatestVersion}}`; its document is `ri.appconfig..mt-pace.config`. No matching captured response exists. Additional response shapes are inferred.

Revisions reuse the PostgreSQL-backed `app-config/documents` kv store shared with GFIS. Reads return content plus locator and permissions, writes return `history`, history pages return `history` entries and a version cursor. Latest and versioned GETs use the local enrollment; PUTs accept explicit enrollment, organization, or namespace scopes. Lists return stored document locators, full lists add content, and both support offset pagination. Imports accept a payload with content and append a normal revision. Reset deletes a document or the requested scope without affecting another scope.

Schema discovery reads a persisted `app-config-schema` registry. The local schema allows object content with arbitrary properties; validation checks this object constraint and scope identifiers. Product-specific fields are not yet constrained. Writes and resets require an administrator, stale writes return `ApplicationConfig:VersionMismatch`, and nonexistent versions return `ApplicationConfig:DocumentNotFound`. Writes await PostgreSQL persistence and check the expected version inside the shared transaction lock; reads refresh revision memory from PostgreSQL so updates from other processes are visible.

`server/test/ai-fde-app-config.test.ts` covers every operation, pagination, concurrent version conflicts, scope isolation, permissions, and PostgreSQL readback. The operation tracer reports PostgreSQL or shared app-config revision memory for all 14 operations.

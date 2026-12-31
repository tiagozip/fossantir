# Browser app config

`BrowserAppConfigAppConfigService` is mounted at `/ai-fde/api/application/configs/custom/browser-app-config`. Its fourteen operations use the shared PostgreSQL-backed application-config store.

Documents are isolated by namespace scope and retain versioned content, author, timestamp and optional messages. Writes enforce optimistic `ifLatestVersion` checks. Load, full and metadata listings, version loads, and PUT/GET history calls read the persisted revisions with paging. Marketplace import appends supplied content, while reset appends an empty object so history remains available. Schema and scope are persisted through the shared type-definition store, and validation checks content against the schema rather than returning a constant result.

`server/test/browser-app-config-ops.test.ts` drives all fourteen client paths through the router and verifies revisions, stale-write rejection, scope isolation, listings, both history forms, schema/content validation (`browserConfigV1`), import, reset and authorization. The client contract in `43df2b01...js` loads `ri.browser..app.config` with `{ type: "browserConfigV1", browserConfigV1: { baseRealmWriteConfig, basLocationOvConfig } }`; no captured success body exists for this config.

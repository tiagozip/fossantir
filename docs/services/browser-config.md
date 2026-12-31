# Browser configuration

`BrowserConfigAppConfigService` is served under `/ai-fde/api/application/configs/custom/appconfig-browser-config` by the shared application configuration store.

Documents are scoped to an organization and persisted as immutable revisions in Postgres. The document list, full list, latest and versioned loads, history pages, marketplace import, reset, and optimistic writes all read or update that revision history. The schema and scope endpoints read a persisted type definition; validation checks submitted content against its property types.

The service accepts both the direct content body used by `validate-content` and the `writePayload.content` envelope used by `validate`. Document GET routes use the instance's default organization because their client contract has no scope argument. The fourteen BrowserConfigAppConfigService operations resolve to `aiFdeApi` in the operation extractor and are dispatched through the router by `server/test/browser-config.test.ts`, including versioned read-back, paged history, imported content, schema validation and reset history; the traced calls access PostgreSQL.

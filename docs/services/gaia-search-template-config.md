# Gaia search-template configuration

The search-template config is mounted at `/ai-fde/api/application/configs/custom/appconfig-gaia-mt-searchtemplateconfig/`, reusing the GFIS handlers and PostgreSQL `app-config/documents` KV state. The client bridge exposes the same config contract on Gaia; its existing `/gaia/api` mount also gains document GETs and full listing.

Covered operations: PUT `document`, `document/load`, `document/full`, `document/history`, `write`, `import-marketplace-payload`, `reset`, `validate`, and `validate-content`; GET `document/{documentId}`, `document/{documentId}/{version}`, `document/{documentId}/history`, `type/schema`, and `type/schema/scope`.

Writes use `{scope, intent, writePayload: {content, metadata}}`, including optimistic `ifLatestVersion`. Scope-aware reads preserve revision history. Legacy GETs resolve the stored document scope and reject ambiguous IDs rather than selecting arbitrary cross-scope content. Full listing returns loaded documents including locator and permissions.

The existing JSON persistence format is unchanged; a Map indexes the in-process revision cache. Tests assert two writes, historical reads, listing, full loading, scope isolation, persisted marketplace imports and resets, schema lookup, and input-dependent validation.

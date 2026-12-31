# Scoped Titanium application config

All fourteen listed `ScopedTitaniumAppConfigAppConfigService` operations under `/ai-fde/api/application/configs/custom/appconfig-scoped-titanium-config` use the shared GFIS config handler and PostgreSQL application-config store. No separate config store is needed.

Writes accept `scope`, a tagged `intent` with `createDocument` or `updateDocument`, and `writePayload.content` plus revision metadata. Organization-scoped documents support latest and versioned GET, scoped loading, metadata/full listing and descending history. Optimistic version checks reject stale updates. Import accepts `documentId`, `scope` and `payload` or `content`; reset appends an empty revision. Schema properties are inferred from stored organization documents; validation checks content against the registered object schema.

`server/test/scoped-titanium-app-config.test.ts` exercises all fourteen operations with revision readback, schema inference, validation failure, import and reset assertions. Traced successful calls all access PostgreSQL. No matching captured response exists; shapes follow the bundled clients and existing GFIS conventions.

# Namespaced Gaia config

The fourteen `NamespacedGaiaConfigAppConfigService` operations under `/ai-fde/api/application/configs/custom/appconfig-gaia-mt-ns-config` use the shared postgres-backed app-config revision store in `server/lib/app-config-store.ts`. The same store serves Gaia's normal `/gaia/api` mount.

The bundles `d510453a…` and `b5518786…` establish the paths and scoped write envelope: `{scope:{type:"namespace",namespace:rid},intent:{updateDocument:documentId},writePayload:{content,metadata:{message,ifLatestVersion}}}`. Writes enforce optimistic version checks. Load, listings and both history forms read those revisions. Legacy GET forms use the optional `namespace` query parameter, defaulting to `default`.

Full document listing returns `{documents:[{documentId,content,metadata}]}`. Import accepts `{scope,documentId,content}` (or `payload`) and creates a revision; reset accepts `{scope,documentId}` and removes its revisions. Both require an administrator, as do normal writes. Validation computes object validity and error messages from supplied content. Schema/scope read an optional `app-config-types` postgres KV definition, falling back to an open object schema with Gaia's known `dataOverlays` and `enterpriseMapLayers` array properties. These additional response shapes are inferred; no API captures exist in the repository.

`server/test/ai-fde-gaia-config.test.ts` exercises all fourteen operations, revision retrieval, namespace isolation, history pagination, import/reset and validation changes. The test checks the complete operation path set against a fresh isolated database. The operation tracer shows postgres, shared store memory or computed validation for every path.

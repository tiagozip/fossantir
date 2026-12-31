# BlockSetTransportService

Prefix: `/marketplace/api/block-set-transport` in `server/services/marketplace.ts`.

Exports select persisted packaged-product versions and return a signed `fossantir-block-sets-v1` JSON archive as `application/octet-stream`. Bulk export accepts `blockSetVersions`; single export uses the version path parameter. The service persists an Ed25519 signing key in Postgres and verifies archive signatures before imports. Upload, bulk upload and as-code upload merge versions into the existing marketplace packaging store, register imported manifests with the installation engine, increment a per-user upload quota and, for as-code imports, persist the parent Compass folder and archive hash. Permission responses derive from store existence, the current user's admin status and remaining quota. Signing-key and quota reads are state-backed.

Tests also reject a signed archive whose product payload was changed, confirm that reads return the persisted signing key and quota rather than regenerating state, and check the separate export and upload permissions for a non-admin.

The r16 verification confirms successful Postgres-backed traces for all eight listed transport operations. The r17 router-level regression independently verifies the same eight routes, including actual binary export and import, with PostgreSQL-backed traces. The bulk selection regression checks that unrelated products are excluded and nonexistent versions return 404.

Bulk uploads reject archives that would exceed the remaining per-user quota before changing products or quota. The archive schema and permission envelope are local backwards-compatible choices because no captured transport body exists in the corpus.

# Gaia application config

`GaiaAppConfigAppConfigService` is mounted under `/ai-fde/api/application/configs/custom/appconfig-gaia-mt-config` (the operation inventory base) and `/gaia/api` (the client settings base).

All fourteen operations are implemented: scoped listing, full listing, latest and versioned reads, both history APIs, load, write, reset, marketplace import, schema, scope and both validation APIs. Revisions reuse the PostgreSQL `app-config/documents` kv store and preserve optimistic version checks and administrator-only writes from `gfis`.

Bundle settings use `scope: {type: "namespace", namespace: rid}`, `intent: {type: "updateDocument", updateDocument: id}` and `writePayload: {content, metadata: {message, ifLatestVersion}}`. Map latitude, longitude, zoom and panning speed are validated against the ranges enforced by the client. Other content is extensible JSON. Schema derives properties from current stored content; namespace scope defaults to the existing store's declared scope.

Legacy GET reads have no scope argument in the bundle contract: they select the most recently written scope, with an optional `namespace` query filter for explicit selection. Reads and schema derivation use the persisted PostgreSQL snapshot, including changes made by another process. Reset adds an empty revision rather than destroying history. Marketplace import accepts `documentId`, `scope` and `content` (or `payload`) and appends a revision. No captured marketplace request exists locally.

`server/test/gaia-app-config.test.ts` exercises all fourteen operations and checks content, revision ordering, validation and reset/import effects. Traces show shared app-config memory, PostgreSQL writes, and input-dependent validation compute.

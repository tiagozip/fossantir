# Compass aliases

The operation extractor explicitly binds `CompassAliasService` to `compassApi`. The r17 traced regression confirms an empty batch does not erase existing aliases or their PostgreSQL state. The assigned POST operation is live and verified.

`CompassAliasService.setAliases` is `POST /compass/api/batch/aliases`, implemented by `server/services/compass-alias.ts`. The client sends a map of resource RID to alias. The handler validates every entry and write permission before changing the shared Compass aliases, persists the Compass state to PostgreSQL, and returns 204. Empty strings clear aliases.

`server/test/compass-alias.test.ts` verifies two aliases, a partial clear, decorated resource reads, PostgreSQL persistence, and that unknown resources or invalid alias types leave valid entries unchanged. Tracing shows PostgreSQL work for successful requests. The unresolved inventory label is stale; no parallel alias store or handler is needed. The r16 verification additionally replaces both aliases in one request, then reads the new resource decoration and persisted alias map.

# CorsConfigurationService

Persists enrollment CORS configurations in PostgreSQL `kv` under namespace `cors-configurations`, keyed by enrollment RID, and exposes them to `configuredCorsOrigin` for public API requests.

The bundle explicitly selects `controlPanelApi` for both reads and patches; the unresolved endpoint inventory is stale. The router already discovers the named service export. The contract test also inserts and reads stored configurations directly from PostgreSQL to confirm GET is database-backed, checks that invalid origin and invalid domain patches are rejected without mutating state, and verifies that configured origins are enforced by `configuredCorsOrigin`. A removal patch returns the remaining domain map, which subsequent GET calls read from PostgreSQL. Both operations have successful `pg` traces.

## Endpoints (`/control-panel/api/cors/enrollment`)

- `GET /cors/enrollment/{enrollmentRid}/is-available`: returns `true` once the enrollment has at least one configured domain, `false` otherwise.
- `GET /cors/enrollment/{enrollmentRid}`: returns the domain-to-configuration map for the enrollment.
- `PUT /cors/enrollment/{enrollmentRid}`: validates and patches a single domain entry (`domain` or `domainName`, deduplicated `http`/`https` `allowedOrigins`), deleting the domain when `configuration` or `allowedOrigins` is `null`.

Domain patches for the same enrollment are serialized in PostgreSQL; concurrent patches to separate domains preserve both entries.

# Client installations

`ClientInstallationService` is served under `/multipass/api`.

- `GET /client-installations` lists installations in the selected `organizationRid`.
- `PUT /client-installations/{clientId}` stores operations, resources, marking IDs and consent settings for an existing inbound client.
- `GET /client-installations/{clientId}` reads the saved installation.
- `DELETE /client-installations/{clientId}` removes it.

The existing third-party application client store supplies current client metadata on every read, excluding secrets. Installations use the existing Postgres KV helper and are scoped by organization. List responses are arrays; individual responses contain `client` and `installation`, as consumed by the client installation reducer. Missing clients or installations return 404. This registration does not expand OAuth token scopes or grant resource ACLs.

The r13 `server/test/client-installations.test.ts` invokes all four operations through the router, asserting durable updates, organization isolation, fresh client metadata, excluded secrets and deletion. All four successful operations record PostgreSQL work in the tracer. An r15 rerun verified routed write, read, organization list, and delete calls against durable KV state. The unresolved operation listing does not reflect the existing `/multipass/api` implementation. The r17 verification reran list, put, get and delete through the router and traced PostgreSQL work for every successful operation.

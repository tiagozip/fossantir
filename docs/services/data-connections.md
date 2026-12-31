# Data connections

`DataConnectionService` is served at `/ai-fde/api/data-connections` and reuses the Magritte coordinator source, extract, and run stores rather than maintaining a parallel connector catalog.

`available-sources` derives its entries from the registered connector kinds. `default-namespace` reads the shared Compass root folder and checks access. Source create, update, delete, get, and paginated list operations persist through the coordinator's PostgreSQL-backed source store and isolate non-admin users to their own records.

Sync get and list operations expose existing Magritte extracts and their latest run status after dataset authorization. Sync actions accept `RUN` or `TRIGGER`, execute the existing extract engine, and return the resulting run alongside refreshed sync records. The request shapes accept singular IDs or ID arrays because no captured response bodies are available; responses retain both the Fusion-oriented `sources` or `syncs` fields and record RIDs.

`server/test/data-connections.test.ts` proves dynamic connector discovery, namespace derivation, persisted source CRUD and filtering, pagination, sync filtering, and a real inline-row extract that commits a dataset transaction and file.

## Who can create sources

`server/lib/source-creation-settings.ts` holds the instance setting: `everyone` (the default), `admins`, or `groups` with a list of group ids. Admins can always create sources. `canCreateSources()` answers for the current user, with group membership read from `group_members`, and `assertCanCreateSources()` throws an `AccessDeniedError` that the router turns into a 403 `Default:PermissionDenied`.

The client reads `globalPermissions.canCreateMagritteSourceV2` from GraphQL (`ExternalSystemsSettingsPaneQuery`, `SearchPanelQuery` and the source creation dialogs) and shows "You do not have permission to create sources." when it is false. It is the only create-source flag in the bundles; the components call it `canCreateMagritteSource` internally. `server/services/graphql-gateway.ts` resolves it from the setting.

The server checks the setting on every path that creates a source:

- `PUT /ai-fde/api/data-connections/source`
- `POST /magritte-coordinator/api/sources`
- `POST /magritte-coordinator/api/source-store/source/v2` and `source/v3`
- `POST /magritte-coordinator/api/external-stack/<rid>/create-magritte-source-v2`

The last four go through `createSource` in `magritte-coordinator.ts`, which does the check, so a new route that calls it is covered. Updating or deleting an existing source still follows the owner or admin rule.

## Outbound network checks

`server/lib/egress.ts` has the shared check. `publicAddress(host)` resolves the host and refuses it when any address is loopback, private, link-local, CGNAT, multicast, unspecified or an IPv4-mapped private address, then returns the first address. Raw socket connectors connect to that returned address, so a second DNS answer cannot move the connection. `assertPublicUrl(url)` does the same for a URL and for every `host=` query parameter in it. `FOSSANTIR_CONNECTOR_ALLOW_PRIVATE=1` turns the check off.

| connector | status | where |
| --- | --- | --- |
| postgres, redshift, cockroachdb, timescaledb, yugabytedb | blocked | `family/pg.ts`, checked before Bun SQL connects |
| legacy `postgres` connection string kind | blocked | `connectors.ts` |
| mysql, mariadb, tidb, singlestore | blocked | `connector-sql.ts` `withSql` |
| mysql-cdc | blocked | `family/mysql-wire.ts`, pinned address |
| postgres-cdc | blocked | `family/pgrepl.ts`, pinned address |
| mssql | blocked | `family/tds.ts`, pinned address |
| mongodb, including `mongodb+srv` targets | blocked | `family/mongo.ts`, pinned address |
| cassandra | blocked | `family/cql.ts`, pinned address |
| kafka, including brokers learned from metadata | blocked | `family/kafka-wire.ts`, pinned address |
| ftp, ftps, including the passive data connection | blocked | `family/ftp.ts`, pinned address |
| sftp | blocked | `family/sftp.ts`, ssh is given the checked address |
| clickhouse, trino, presto, databricks, snowflake, bigquery, oracle (ORDS), elasticsearch, opensearch | blocked | `family/http.ts`, which now checks by default |
| s3-files, gcs-files, azure-blob-files, http-files, google token urls | blocked | `family/http.ts` |
| csv-url, s3, s3-prefix | blocked | `connectors.ts` |
| rest-api | blocked | `connector-rest.ts` |
| saas sources and rest template, graphql, odata, sap odata, saas exports and oauth token urls | blocked | `saas-engine.ts`, `saas-oauth.ts` |
| webhooks | blocked | `webhook-runtime.ts`, also honours `FOSSANTIR_WEBHOOK_ALLOW_PRIVATE` |
| OAuth2 client token exchange | blocked unless the token endpoint is this server's own origin | `services/oauth2-clients.ts` |
| sqlite, duckdb, local-files, inline-rows | not networked | local files under the data directory, duckdb runs with `enable_external_access` off |
| webhook-events and listeners | not networked | inbound only |
| agents, on-prem proxy, secure tunnels, external stacks | not networked | the server records them and agents connect in; no outbound connection is opened |

Redirects are refused, not followed, in every HTTP path above. The admin-only `/fossantir/api/connections` (Connections app) ClickHouse and Postgres connections are not checked, because they default to the instance's own local databases and only admins can create them.

The Bun SQL connectors check DNS once and then let the driver resolve again, so a host whose DNS answer changes between the two lookups could still reach a private address. The raw socket connectors do not have this gap.

Tests: `server/test/source-creation-permission.test.ts` covers the flag for each mode for admins, group members and other users, and the 403 on every create endpoint. `server/test/connector-egress.test.ts` points every networked connector at `127.0.0.1`, `10.1.2.3`, `169.254.169.254` and `localhost`. `server/test/source-creation-browser.test.ts` opens Pipeline Builder's import dialog as a normal user and checks the flag and the absence of the permission message.

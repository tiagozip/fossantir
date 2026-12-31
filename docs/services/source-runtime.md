# source runtime

`SourceRuntimeService` lives under `/magritte-coordinator/api/source-runtime/sources` and is implemented in `server/services/source-runtime.ts`, tested in `server/test/source-runtime.test.ts`.

The function-preview caller first calls `applySources` (`POST /foundry-container-service/api/internal/sources`, `server/services/external-systems.ts`), which stores a one-time `{accessKey, secret}` grant per source in the `external-system-access` credential scope. It then sends those pairs as `sources` to `bulkGetSourceConnectionParametersForJobs`, with `generateEgressProxyToken`, and reads `sourceConnectionParameters`, `egressProxyToken` and `validNetworkEgressPolicies`.

## operations

- `PUT /connection-parameters/getForJobs/bulk` needs a grant per source whose digest matches, issued to the caller for that same source and not expired. grants are consumed on use (deleted from the credential store), so a replay is `PERMISSION_DENIED`. the response holds the source config's `connectionParameters` (or the config itself) with `cred:` secret references resolved, the union of the sources' `validNetworkEgressPolicies`, and with `generateEgressProxyToken` a proxy token. the token is stored encrypted in the `source-runtime-proxy` credential scope with its source ids, trust level and user, and its newest value is kept in kv `source-runtime`.
- `POST /{sourceId}/connection-parameters/getForJobs` takes one grant (the pair itself or `{oneTimeAccessKeyAndSecretPair}`), consumes it, and returns the resolved parameters.
- `PUT /connection-parameters/getForHighTrustEnv|getForScopedToken|getForUserSession/bulk` take `{sources: [rid]}` (or a list) and return resolved parameters per source. no grant is needed, only that the caller created the source or is an admin.
- `PUT /resolved-credentials/bulk` returns the resolved `credentials` block of each source.
- `PUT /proxy-tokens/getForHighTrustEnv|getForLowTrustEnv/bulk` issue one proxy token per source, tagged `high` or `low`.

Bulk lookups read the source registry once per request, so the returned parameters and egress policies come from the same configuration snapshot. Every requested grant is validated before any is consumed.

Unknown sources answer 404, sources of other users 403, an empty source list 400. The dispatcher tests cover all eight operations, grant replay rejection, source isolation, and a config patch followed by fresh parameter and credential lookups without restarting. The extractor pins `SourceRuntimeService` to `magritteCoordinatorApi` rather than unrelated candidates inferred from co-bundled clients.

The traced calls for all eight routes read PostgreSQL. Proxy-token results contain only the requested source IDs, and the high- and low-trust requests issue distinct credentials for the same source.

## not done

There is no egress proxy that consumes the issued tokens. they are validated records only, so an enforcing proxy would read the `source-runtime-proxy` scope. `On-Behalf-Of-Authorization` is not used to scope the user-session variant: the calling session user is used. response shapes are inferred from the single client call site (`c3a03945...js`, `00fc584c...js`).

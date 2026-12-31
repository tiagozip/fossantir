# External transforms configuration

The r17 routed trace verifies the three mutations. A replacement regression test checks that standard setup replaces the prior source binding without disabling the repository, and that deletion removes the persisted setup.

The r16 focused probe and traced tests verify all three mutations. The source setup test reads back the source and repository RIDs from the persisted request as well as checking repository enablement.

`ExternalTransformsConfigService` is mounted on `/code-assist-proxy/api`. `POST /external-transforms-preview-config/setup-external-transform` and `POST /external-transforms-preview-config/setup-source-external-transform` store per-repository configuration in the PostgreSQL KV store and flip the shared repository default-enabled setting. Ownership uses `On-Behalf-Of` when present, falling back to the authenticated caller. `DELETE /external-transforms-preview-config/setup-external-transform` disables and deletes only configurations owned by that caller, returning `{removedRepositoryRids}`; repeating deletion returns an empty list.

The client bundle defines the paths and optional `On-Behalf-Of` header. No captured API response was available, so response bodies are inferred. `server/test/external-transforms-config.test.ts` checks standard and source-based setup, readiness queries, caller-scoped deletion, idempotent repeat deletion, and PostgreSQL persistence. Traced runs confirm PostgreSQL writes and shared repository-settings memory across all three mutations, and `scripts/operations/extract.ts` maps the whole service to `codeAssistProxyApi`.

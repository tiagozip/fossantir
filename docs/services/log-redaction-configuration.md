# log redaction configuration

`LogRedactionConfigurationService` is served under `/foundry-telemetry-service/api/redaction/enablement` by `server/services/log-redaction-configuration.ts`. The bundle exposes the client in the execution history enablement screen; request field names are inferred from that client where visible and otherwise kept tolerant.

- `POST /project/{projectRid}` stores the project enablement body, including `organizationRid` and `areUnredactedLogsEnabled`. `PUT /project` reads enablements for `projectRids`. `PUT /projects-enabled-for-org/{organizationRid}` lists enabled projects for that organization.
- `POST /resource/{owningRid}` stores an override (`enable`, `disable` or `clear`). `POST /batch/resources` accepts `{overrides:{rid:override}}` or a list of `{owningRid, override}`.
- `PUT /resources`, `/resources/v2` and `/resources/v3` resolve effective enablement for `owningRids`: a resource override wins, otherwise the containing Compass project setting applies.
- `POST /batch/resources/update-project-attribution` reattributes `resources` to their current Compass project and clears their stale override.
- `PUT /trace-owning-rids-for-producing-rids` derives trace owning RIDs from logs accepted by `log-receiver`.

State lives in the postgres `kv` table under namespace `log-redaction-configuration`. `server/test/log-redaction-configuration.test.ts` covers all ten operations, checks persisted batch overrides and attribution directly, and verifies that clearing a resource override restores inheritance from its real Compass project. Disabling that project removes it from the organization's enabled-project listing. The r17 verification run recorded successful Postgres traces for all configuration operations and shared log-memory work for trace attribution.

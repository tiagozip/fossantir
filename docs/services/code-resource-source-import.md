# CodeResourceSourceImportService

The eight operations under `/ai-fde/api/code-resource-source-import` read and update existing Magritte sources. Import relationships live in `SourceRecord.config.codeResourceImports`; usage flags live in `config.codeResourceImportUsageRestrictionsV2`. `saveSources` persists both through the existing PostgreSQL KV store. No parallel source catalog or table is introduced.

- GET/PUT `/code-resources/{codeResourceRid}/sources`: read `{sourceRids}` or replace imports with `{sourceRids}`; PUT also accepts `{sourcesToImport, sourcesToRemove}`.
- GET `/code-resources/{codeResourceRid}/require-source-based-networking`: imported cloud-runtime sources as `{sourceRids}`.
- GET/DELETE `/sources/{sourceRid}/code-resources`: reverse index `{codeResourceRids}`, or remove the requested `{codeResourceRids}`.
- PUT `/sources/{sourceRid}/usage-restrictions`: merge boolean `allowStemmaRepositoriesUsage`, `allowDeployedApplicationsUsage`, and `allowEddiePipelinesUsage` fields.
- POST `/sources/require-source-based-networking`: filter requested `{sourceRids}` by cloud runtime.
- PUT `/sources/usage-restrictions/bulk`: return `{usageRestrictions}` keyed by requested source RID.

Mutations return 204. Paths and methods come from the bundled Conjure bridge; usage flags also appear in the Magritte GraphQL fragments. No captured body exists; collection wrappers and delta field names are inferred. Networking classification uses the existing runtime platform rather than a fixed answer. This API stores restrictions but does not itself enforce network egress or integrate imports into the separate deployed-app execution state.

`server/test/code-resource-source-import.test.ts` verifies forward/reverse imports, deletion, cloud versus agent runtime filtering, flags and persisted source configuration. Traces show shared Magritte memory and PostgreSQL writes.

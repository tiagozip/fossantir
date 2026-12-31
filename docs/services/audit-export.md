# audit-export

`auditExportApi` maps to `/audit-export/api` in `docs/reference/endpoints.json`.

this is a bounded compatibility handler, not a verified Conjure port. GET at the base path returns `{values: [], nextPageToken: null}`. other paths return HTTP 404 with `errorCode: "NOT_FOUND"` and `errorName: "AuditExportService:ExportNotFound"`. these shapes follow the worker task's fallback convention, not a captured service response.

searches of every JavaScript bundle found no direct endpoint-key reference or Conjure call table for this service. no matching captured response exists. the corpus references the audit migration intervention `audit-export:audit3-migration`, the i18n label `auditExport` ("Export d'audit", etc.), an `audit-export-extension` control-panel dialog, and a build `JobTypeOption.AuditExport` grouped under `JobTypeGroup.AuditAndUsage` alongside `AuditPipelineMavenBundle` and `FoundrySqlAuditLogIngestion`. that places audit export in the scheduled-pipeline layer: it is a build job that writes audit records to a sink, configured through the scheduler, not a request/response api. none of these references expose an export request contract or a captured response.

there are no verified write routes, so this handler creates no records or export jobs and does not fabricate shared-store data. direct service contracts and a browser workflow remain unverified.

validation used curl against port 5402. all 19 checks across the three assigned services passed, including all ten channel routes, base pages, unknown-resource errors, and malformed metadata input. the startup log had no router skips and these requests produced no stub log lines. Biome passed. the test server was stopped by port.

## scope

status: out of scope. audit export is a build job type (`JobTypeOption.AuditExport`) that writes to an audit sink, not a request/response api. no bundle exposes an `auditExportApi` request contract and no captured response exists, so there is nothing to serve beyond the existing bounded compatibility handler.

## client contract found

the control panel extension `audit-logs` (chunk `3bedf064f891fc345cbd2e8546e5d748280b49e67f680132925f6fbdd26741f7.js`, `requiredServices` compass, foundry-metadata, foundry-catalog, monocle-search, people, ontology-metadata, checkpoints, provenance, conjunctive operation `audit-export:orchestrate-v2`) is shown only when graphql `auditLogV2PipelineStatus` or `auditLogV3PipelineStatus` resolves to `"ACTIVE"`; otherwise it reports "Audit Export pipeline is not activated." the `AuditExport` component sits in webpack module `309419`, loaded with chunks `97004` and `60231`. chunk `60231` (`6934bceea3340e9071b5a663ad18f60ddefbb9af8cc356b2a885a755f77daad8.js`) is listed in [../reference/unfetchable-chunks.json](../reference/unfetchable-chunks.json), so the screen's own requests cannot be read. the status fields are left unanswered so the extension stays hidden rather than opening a page that cannot render. the audit trail itself is served by `/fossantir/api/audit-log`, see [audit-log.md](audit-log.md) if present in this checkout.

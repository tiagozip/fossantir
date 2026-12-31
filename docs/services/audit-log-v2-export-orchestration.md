# Audit log V2 export orchestration

The bundle exposes eight operations under `/ai-fde/api/v2`. `POST /orchestrate` snapshots organization-scoped audit rows into an existing dataset's master branch, while `POST /orchestrateBranch` requires an explicit branch. Configurations are persisted per dataset and branch in PostgreSQL KV. `GET /datasets/{organizationRid}` lists those real configurations.

`POST /updateExportState/{datasetRid}/{branchId}` and the matching GET round-trip branch cursor state. `POST /orchestrate/{datasetRid}` updates that branch's nonnegative retention period. `POST /cutoverBranch` requires an already orchestrated source and an existing distinct target branch, snapshots current audit rows into the target, preserves its cursor state, and persists a completed cutover job. `GET /cutoverBranch/{id}` reads that job.

The exact success envelopes are inferred because no API capture exists. The service reuses the V3 audit snapshot engine and catalog transaction store. `server/test/audit-log-v2-export-orchestration.test.ts` dispatches all eight operations through the router and verifies organization filtering, branch files, persisted cursor and retention state, and cutover status.

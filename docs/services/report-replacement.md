# ReportReplacementService

Both `/ai-fde/api/replacements` and `/foundry-report/api/replacements` use the existing report store. `GET /{reportRid}` returns the primary replacement RID or null. `POST /{reportRid}` lists `{replacements,nextPageToken}`, accepting `pageSize` and a numeric string page token. `link` and `promote` accept a RID string or `{replacementRid}`; links are deduplicated. Promotion also links the resource. `demote-primary-replacement` clears the primary without deleting links.

The replacement list and primary RID persist in PostgreSQL kv per report. The base report must exist in the report store; persistence of report creation itself remains a separate gap. Request paths and consumers come from the client bundle; no captured response exists. `server/test/ops-137-report-state.test.ts` verifies deduplicated linking, paging, promotion and demotion with traced PostgreSQL work.

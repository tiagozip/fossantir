# ColorGroupV2Service

All five color-group operations on `/ai-fde/api/workbooks/{workbookRid}/branches/{branch}` delegate to the existing Vector workbook store. Groups are saved in the workbook's PostgreSQL `kv` record, exposed in branch detail and copied when a branch is forked. Missing workbooks, branches and groups return specific 404s; invalid or duplicate sort IDs return 400.

The bundle supplies `{title, description, color}` for create/update and `{orderedIds}` for sorting. Create/update return `{colorGroup}`; listing returns `{colorGroups}`. No captured response exists for these operations. `server/test/color-groups-v2.test.ts` exercises all five operations, persisted data, branch isolation and invalid sorting; traces show PostgreSQL writes and shared workbook memory reads.

the sort, update and delete paths are called from `server/test/color-groups-v2.test.ts` with the Conjure path templates filled in.

# Workbook stash recents

`POST /hubble-server/api/insight/workbook-stash/recents/by-workbook` accepts `{ workbookRids: string[] }` (or `savedWorkbookRids`) and returns an object keyed by workbook RID, each value an array of visible stashes sorted by update time. Stashes are saved via `/insight/workbook-stash/save`, persisted in the `hubble/workbookStashes` postgres KV record, and filtered on `context.saved.savedWorkbookRid` or `metadata.workbookRid`. `/recents/by-workbook/drop` removes matching stashes.

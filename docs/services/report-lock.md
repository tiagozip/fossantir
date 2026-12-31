# ReportLockService

`/ai-fde/api/report-lock` delegates to the same handlers as `/foundry-report/api/report-lock`. `lock-elements` and `unlock-elements` take `{reportRid, locks:[{widgetId}]}`; `all-locks/{reportRid}` returns `{latestOffset, lockAndUsers}`. Locks are stored in PostgreSQL kv by report RID. Acquisition and renewal use the current caller, other callers cannot steal or release a lock, and entries expire after 30 seconds. Legacy widget acquire/release routes share this store.

The client bundle supplies the request and response fields; no captured body exists. `latestOffset` remains zero because no lock event stream is implemented. Tests in `server/test/ops-137-report-state.test.ts` verify acquisition, isolation, contention and release. Traced calls show PostgreSQL state work. Concurrent acquisition is not serialized across processes.

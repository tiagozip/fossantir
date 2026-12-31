# UserHistoryService

`GET /compass/api/user-history/recently-viewed` returns the caller's resource views as `{rid, lastViewed}` records, newest first. `POST /compass/api/user-history/recently-viewed/{rid}` records the current timestamp and replaces an earlier view of the same resource.

Compass delegates to the existing workspace history implementation, sharing state with `/workspace/api/user-history` and persisting it in the existing `workspace/recently-viewed` PostgreSQL KV record. Histories are keyed by authenticated user ID. Resources missing from the resource store are omitted from reads. A new user's history is empty, not an invented history of seeded datasets. View writes and batch writes only accept POST.

The client bundles specify an array response and consume each record's RID. No matching captured response exists. `server/test/user-history.test.ts` asserts write/readback, timestamp order, revisit deduplication, missing-resource filtering, user isolation, shared Compass/workspace state and persisted timestamps. Traces show workspace memory for GET and PostgreSQL writes for POST.

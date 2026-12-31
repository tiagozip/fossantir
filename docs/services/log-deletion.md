# Log deletion

`LogDeletionService` serves `DELETE /foundry-telemetry-service/api/log-deletion/owningRid/{owningRid}` via `server/services/log-deletion.ts`. It requires administrator privileges for ungoverned RIDs and `WRITE` access on governed resources, deletes matching `owningRid` and `traceOwningRid` entries from the persisted `log-receiver` log store, purges matching entries from persisted `execution-history-query` global and scoped searches, and returns `{ deleted }`. The client observability deletion dialog discards the response body after awaiting a 2xx response, so `{ deleted }` is inferred while remaining backwards-compatible.

The router contract test checks persisted and cached deletion, preservation of another owner’s logs, and rejection of a non-admin caller for an ungoverned owner.

# CheckStateService

The `/data-health/api/checks/state` operations share the existing PostgreSQL `data-health/state` record with GraphQL and the evaluator. Batch incidents, pause flags, snooze details and global pause reads now use persisted snapshots. Unsnooze removes the active snooze and records an UNSNOOZE event. New `POST /snooze-history` takes `{checkRids, startExclusive}` and returns a RID-keyed map of chronological `snoozeDetails` and `unsnoozeDetails` entries (shape read from the dashboard client code).

`server/test/check-state.test.ts` verifies all six assigned operations through state transitions and a failing check's real issue. Traces record PostgreSQL reads/writes. Existing GraphQL unsnooze and expiry cleanup do not yet append history events.

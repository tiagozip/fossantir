# SessionHistoryService

The client mounts this service at `vectorApi` (`/vector/api`). Its request table and consumers confirm `nextPageToken` in the POST body, `pageSize` in the query, `workbookBranchSessions` in branch pages, `{session}` on individual lookup, and `sessionRid` and `sessionStartTime` on entries. No captured response is present. `profileSessions` and an offset string token are inferred.

- POST `/sessions/workbooks/{workbookRid}/branches/{branch}` pages persistent history for exactly that branch.
- POST `/sessions/profiles/{profileRid}` pages sessions associated with an existing Vector profile.
- GET `/sessions/workbooks/{workbookRid}/branches/{branch}/session/{sessionRid}` returns the stored session, rejecting cross-branch lookups.

The existing Vector `pingSession` operation now creates a session in PostgreSQL `kv` namespace `vector:sessions`, retaining it across subsequent pings. `invalidateSparkModule` and changing the branch profile end the active association; the next ping records a new session without deleting history. Profiles are taken from the branch's existing `profile.profileRid` setting. Profile history filters out workbooks the caller cannot read. Cloned branches do not inherit active or pinned session identifiers. Page sizes are bounded to 1–1000; malformed offsets return 400. Offset tokens must be digit strings; JSON booleans, arrays and whitespace are rejected rather than coerced to offsets. The same validation applies to branch and profile pages.

This is environment session bookkeeping, not Spark execution. Status remains not started and rollback validations are not invented. `server/test/vector-session-history.test.ts` checks creation, reuse, invalidation, pagination, profile filtering and branch isolation. The lifecycle test sends serialized HTTP requests through router dispatch, exercising the actual service registration, access checks and response filtering. Traced successful calls for all three operations show PostgreSQL state. The focused test also checks missing profiles, workbooks and branches, and an empty profile page.

# Enrollment permissions

`server/services/enrollment-permissions.ts` implements the enrollment permission client under `/control-panel/api/enrollment-permission`.

Role reads now load Postgres KV state on every request; grant and custom-role mutations serialize with a transaction advisory lock and persist before returning. The existing `state` key for the default enrollment is preserved. V1 principals use `{principalId, principalType}`; v2 uses the user/group/everyone union. Grant changes add and remove principals idempotently.

`server/test/enrollment-permissions.test.ts` verifies the listed PUT role-grants, GET role-grants-v2 and GET roles operations, plus custom-role updates and deletion. The operation tracer records `pg` for all three listed operations.

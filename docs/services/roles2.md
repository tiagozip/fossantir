# Roles v2

`Roles2Service` under `/multipass/api/roles/v2` persists custom role sets and roles in the database-backed key/value store. The edit and ordered edit operations apply operation, workflow, assignment, name, description, and deletion changes. Preview operations compute the same resulting roles without saving. Role-set edit, delete, and undelete mutate persisted sets, while `all-including-deleted` exposes deleted roles and `roles/roleSets` resolves the sets that own requested role IDs.

Role mutations are restricted to administrators. Built-in organization and Compass roles remain available alongside custom roles.

`server/test/roles2-operations.test.ts` uses explicit `/roles/v2` contract paths so the operation inventory recognizes the seven previously unrecognized tests. It checks previewed operation changes and activity payloads without persistence, deleted-role visibility, role-to-set lookup, and role-set edit/delete/restore with subsequent reads. All seven listed operations return 200 with PostgreSQL activity under `scripts/operations/trace-preload.ts`. The paths and methods are confirmed from the bundled `Roles2Service` client; no matching captured response exists, so the existing local response shapes remain inferred.

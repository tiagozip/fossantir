# Marketplace Maven groups

`server/services/marketplace-maven-group.ts` serves four operations under `/marketplace/api/marketplace-maven-group`.

- GET `/{marketplaceRid}/maven-group` returns `{mavenGroup?}`.
- PUT the same path persists `{mavenGroup}` with database-enforced uniqueness.
- POST `/{marketplaceRid}/maven-group/validate` checks syntax and collisions, returning the client's `success` / `failure` union (`groupMalformed`, `groupAlreadyUsed`).
- POST `/marketplace-rid-for-maven-group` resolves a JSON string to an optional marketplace RID.

Validation is read-only: it permits the current owner's group and does not reserve a candidate group or change the current assignment. A regression test checks that another marketplace can claim a validated candidate.

Replacing a group frees the previous identifier for assignment to another marketplace. Forward and reverse lookups both follow the new assignment. Concurrent assignments of the same group retain exactly one owner; the losing write returns a conflict, including when Bun exposes PostgreSQL SQLSTATE 23505 through `errno` rather than `code`.

The bundle confirms the marketplace endpoint key, write body and validation union. No dedicated response capture exists; read shapes are inferred. Migration `223_marketplace_maven_groups.sql` owns the mapping. The test covers round trips, replacement, reverse lookup and collisions, including malformed PUT and reverse-lookup inputs and rejected duplicate writes leaving the original owner unchanged; traced successful calls for all four operations access PostgreSQL.

# soho-service

`NohoService` stores projections, friend columns, compaction strategies, projection builds, mappings, events, and per-transaction build states in Postgres KV namespaces prefixed by `noho-`. Both current and deprecated projection routes address the same records.

Projection creation accepts the high-level client request `{ projectionDefinition, referenceBranch }`. The stored response includes a generated `projectionId`, a projection dataset RID, the high-level `description`, and a physical `definition` derived from filter or join optimization. List and batch-get responses use `{ projectionId, projection }` entries, matching the dataset client.

Build create/update/delete, start, event, retry, done, lost, conditional processing, and tombstone cleanup mutate branch-specific records. Freshness compares a successful build transaction with committed source transactions and returns the client's `built`/`unbuilt` union plus complete/partial build state. Available resources are committed transactions from the existing catalog transaction store.

`server/test/noho-retention.test.ts` exercises all five routes with persisted policy readback, branch isolation, validation, both deletion modes and an encoded branch name. The policy envelope and supported filter fields are inferred; no captured response body is available.

other endpoints return a Conjure-style 404.
Friend columns are stored as source/friend pairs and returned grouped by source column. Projection mappings and compaction strategies round-trip their supplied bodies. Deleting a projection also removes its build, mapping, and compaction records.

`NohoRetentionService` continues to store per-dataset, per-branch retention policies in the `noho-retention` namespace. It validates duration and constant filters and supports read, filters, soft delete, and hard delete.

The response types for operational endpoints were inferred from client switch sites in `982a3f82ad7b…`; no captured API bodies exist for this service.

`server/test/noho.test.ts` calls every `NohoService` operation (projections in all route generations, friend columns, compaction, builds, events, mapping, freshness, build state, lost builds) against Postgres and reads each write back.

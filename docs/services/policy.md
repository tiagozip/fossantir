# PolicyService

PolicyService has two existing local mounts: repository operations at `/stemma-pull-request/api/policy` and approval task policies at `/approvals/api/policy`. The unresolved endpoint keys in the operation inventory do not mean these handlers are absent.

`server/test/policy-operations.test.ts` verifies all 11 operations using the existing stores: structured and JSON repository writes/readback, batch lookup, task policy creation/readback, resource filtering, individual and batch updates, and soft deletion. Traces show PostgreSQL state for repository calls and task mutations; task reads observe shared approval-policy memory. Existing task policy version query semantics remain unchanged.

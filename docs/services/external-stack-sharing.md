# External stack sharing

The r17 routed run verifies all five operations and checks that both discovery routes include datasets nested in a shared project but exclude unrelated datasets.

The r16 focused probe and traced tests verify all five operations. Both the ID list and bulk metadata exclude a dataset once its project is unshared.

`ExternalStackSharingService` resolves to `magritteCoordinatorApi`. Its five operations share and unshare Compass projects with registered destination stacks, select projects by stack RID, list datasets within shared project ancestry, and bulk-select synchronized datasets by ID. Sharing changes persist on the existing PostgreSQL-backed Magritte external-stack registry; no parallel store is introduced.

`server/test/magritte-external-stacks.test.ts` verifies write/read/unshare behavior, dataset selection, persisted project membership, malformed input, and empty selections. The r15 trace shows PostgreSQL writes and shared registry memory on all five operations. These are local sharing metadata and discovery operations, not remote replication. No matching captured API body exists; see [magritte-external-stacks.md](magritte-external-stacks.md) for inferred wire wrappers and registration semantics.

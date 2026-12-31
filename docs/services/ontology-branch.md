# OntologyBranchService

Base `/ontology-metadata/api`. The client contract was inspected in `2e670b52…js`. Branch state uses the existing `fossantir/ontology-changes` PostgreSQL KV record; no second branch store is introduced.

Verified operations: global-branch lookup, service-branch creation, bulk-load, load by RID/version/proposal, load markings, set organization markings, set lock, validate and discardChangesV2. Service branches validate the requested ontology, persist through the shared branch store, honor display name and global branch RID input, and return both the branch entity and RID. Proposal lookup resolves the existing approval task association. Boolean lock requests support both locking and unlocking. Validation computes entity conflicts against mainline modifications since the branch base version. Discard clears staged requests and affected-entity diffs without changing mainline.

`server/test/ontology-branch-operations.test.ts` dispatches branch operations through the service router, creates a branch and approval proposal, checks global RID lookup (`GET /ontology/branch/global/{globalBranchRid}`) against the persisted `ontology-changes` record and a missing RID, creates a conflicting type-group modification, validates the conflict and discards it. Every listed branch operation has a successful PostgreSQL trace. `server/test/ops-056-ontology-branch.test.ts` also verifies global RID lookup directly.

Unknown branch/version/proposal loads still retain the existing master fallback. Validation currently reports conflicts, not every ontology schema invariant. Version identifiers are inherited from the existing store and can collide between branches with equal base versions and request counts.

# Network policy service

`NetworkPolicyService` is served under `/ai-fde/api/network-policies`. Policies, permissions, approval state, group membership, bucket routes, and egress security groups persist in the database-backed key-value store. Create and request operations preserve the supplied policy fields; batch, enrollment, resource, global, group, permission, route, and CIDR reads derive their results from that state. Patch, migration, disapproval, permission, group synchronization, and deletion operations update the same records.

The bucket operation creates a policy only when the enrollment does not already have one for that bucket. Route resolution selects persisted policies by RID and includes the persisted security groups. The three route-list versions currently expose the same underlying route information.

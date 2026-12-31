# multipass groups

`server/services/_multipass-directory.ts` handles Group Administration operations under `/multipass/api` using the Postgres account and group tables.

- `PUT /groups/members/all` and `/groups/members/immediate` accept `{groupIds}` and return `memberPrincipalIdsByGroupId` plus the deduplicated user `principals`. The local directory does not model nested groups, so all and immediate are equivalent.
- `GET /groups/memberships/all/on-behalf-of` and `/groups/memberships/immediate/on-behalf-of` resolve the `On-Behalf-Of` user header and return that user's persisted groups, including Everyone. They are likewise equivalent until nested groups exist.
- `PUT /groups/memberships/all` accepts `{principalIds}` and returns `groupsByPrincipalId`, mapping each requested principal to its group grants.
- `POST /groups/update` requires group-administration permission, updates the group's persisted name and description, and round-trips custom array-valued attributes from the group settings store.

`server/test/group-administration-operations.test.ts` creates a group and user, changes membership, verifies both member and membership directions, updates and reads attributes, verifies access control, and removes then restores the membership. Both all/immediate member queries and both on-behalf-of membership queries must reflect these changes. The r14 rerun additionally checks empty batch selection and deduplication of principals when a group ID is repeated. The client contract passes the principal as an `On-Behalf-Of` header rather than a query argument. Direct router probes resolve all four operations to `multipassApi`, and each successful traced test call reads Postgres; their unresolved inventory rows are stale. The r15 regression sends every request through `dispatch`, including the real JSON body and `On-Behalf-Of` header, so service registration and routing are covered as well as directory behavior.

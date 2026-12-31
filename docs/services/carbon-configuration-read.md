# Carbon configuration reads

The legacy workspace and workspace/version reads use the same PostgreSQL version records as the V2 endpoints. The former returns the latest version; the latter returns the requested version or 404. Both return `{rid, configuration, metadata}`.

`GET /configuration/workspace/{workspaceRid}/members` reads `carbon_workspace_members` and returns `{groupsWhoAreMembers}`, defaulting to `[]` until updated through `POST .../members/update`.

Workspace search applies its limit after removing workspaces and recent resources the caller cannot see.

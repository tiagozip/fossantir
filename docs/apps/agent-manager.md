# agent-manager

`/workspace/agent-manager` successfully boots using the fallback Compass shell (since `server/shells/agent-manager.html` is not explicitly required; the generic Workspace shell knows how to mount it). 

The application uses standard GraphQL queries for its main screens:
- `AllAgentsTableQuery` fetches the list of agents (mocked via `agent-manager-queries.json`).
- `CreatedByFilterPrincipalQuery` lists the principals for filtering.
- `SelectWalkthroughsForAppQuery` fetches app walkthroughs.

With these queries mapped in the GraphQL gateway, the app shell renders successfully and shows the agent listing without any 404 fallback or `PersistedQueryNotFound` errors.

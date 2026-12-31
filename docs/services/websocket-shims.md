# websocket shims

`server/index.ts` directly upgrades websocket endpoints that are declared in `docs/reference/endpoints.json` but have no observed browser frame contract. these paths share `server/services/websocket-shims.ts`:

- `/eddie/ws`
- `/code-assist-proxy/ws/api`
- `/fusion-file-conversion/ws`
- `/language-model-service/ws`
- `/notifications/ws`
- `/stream-proxy/ws`
- `/solution-design/ws`
- `/vector/ws`
- `/map-rendering-service/ws/subscriptions`

the shim is intentionally inert. it answers text `ping` with `pong`, JSON `{ "type": "ping", "payload": ... }` with `{ "type": "pong", "payload": ... }`, and GraphQL-style `connection_init` with `connection_ack`. it does not fabricate domain events.

service-specific websocket handlers still own the paths where the client or companion agents have a known contract:

- `/code-assist-proxy/ws/api/workspaces/{workspaceRid}/endpoints/{endpointId}`: JSON-RPC language-server bridge.
- `/fusion-file-conversion/ws/{uploadId}`: import progress and completion events.
- `/notifications/ws/inbox` and `/graphql-gateway/ws/subscription`: GraphQL notification subscription data.
- `/object-set-watcher/ws` and `/object-set-watcher/ws/subscriptions`: object-set subscription acknowledgements.
- `/on-prem-proxy/ws/tunnel`: agent tunnel protocol.
- `/stream-proxy/ws/{viewRid}/liveRecords`: stream records.

the shim paths are covered by `server/test/websocket-shims.test.ts`, which verifies authenticated upgrades, ping responses and anonymous 401s. the map rendering subscription socket is covered there too, including a GraphQL-style `connection_init` plus `subscribe` probe that now completes instead of hanging.

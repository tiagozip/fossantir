# on-prem-proxy

`server/services/on-prem-proxy.ts`, tests in `server/test/on-prem-proxy.test.ts`. a Playwright browser check on port 6377 also opened an authenticated websocket to `/on-prem-proxy/ws/tunnel`, sent `hello` and `ping`, and received `ready` and `pong` with no stub line.

The client config lists `onPremProxyWebsocket` as `/on-prem-proxy/ws/tunnel`. No client bundle opens that socket (only the agent software does), so the wire protocol is ours. `server/index.ts` upgrades the path after authentication (session cookie or bearer token); anonymous callers get 401.

## protocol (JSON text frames)

agent to server:
- `{type:"hello", agentId}` registers the tunnel. server answers `{type:"ready", agentId}`. a second hello on the same socket closes it with 4429, a newer socket for the same `agentId` replaces the old one (old one closed with 4409).
- `{type:"ping", payload}` is answered with `{type:"pong", payload}`.
- `{type:"response", id, status, headers, body}` and `{type:"error", id, message}` settle a relayed request.

server to agent:
- `{type:"request", id, method, url, headers, body}`.

any other message before `hello` closes with 4401, malformed JSON with 4400.

## server API

`requestThroughTunnel(agentId, request, timeoutMs)` sends a request through a connected agent and resolves with `{status, headers, body}`. it rejects when the agent is not connected, answers with an error, disconnects, or times out (30s default). `connectedAgents()` lists live tunnels.

Nothing in fossantir routes connector traffic through tunnels yet; the connectors still talk to their sources directly (see `docs/data/connectors.md`).

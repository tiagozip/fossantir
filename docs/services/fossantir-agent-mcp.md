# fossantir agent and mcp

`/fossantir/api/agent` and `/fossantir/api/mcp` are not client-called endpoints today. a repo-wide grep outside `bundles/frontend/` only finds them in `docs/todo.md`, and a grep of the shipped bundle corpus finds no request path literal for either prefix.

that means there is no stock Foundry screen in this checkout that can prove a transport or payload contract for them yet. unlike `/fossantir/api/ai`, which is built and documented in [data/fossantir-layer.md](../data/fossantir-layer.md), these two prefixes remain design notes until a fossantir-owned client or a captured caller lands.

## current blocker

- no caller in the shipped bundles
- no captured requests under `server/captured/`
- no transport choice proven for MCP beyond the already built internal `/fossantir/api/ai/tools` HTTP surface

## what would make them buildable

one of:

- a fossantir-owned UI or CLI that chooses the request and response shapes
- captured traffic for a real caller added to `server/captured/`
- a separate design doc that fixes the MCP transport and message format for fossantir, independent of Foundry compatibility

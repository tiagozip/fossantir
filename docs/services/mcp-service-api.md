# mcp service api

`mcpServiceApi` maps to `/mcp/api` in `docs/reference/endpoints.json`. this module returns a Conjure-style 404 with `errorCode: "NOT_FOUND"` and `errorName: "McpService:EndpointNotFound"` for requests under that prefix. it does not claim to implement an MCP protocol or a Foundry registration API.

## contract evidence

searches across `bundles/frontend` JavaScript files found no `mcpServiceApi`, `McpService`, `MCPService`, or `/mcp/` literal and no Conjure service call whose service name contains MCP. there are no MCP captured responses under `server/captured`.

bundle `36a53dfa8493b77c8c7724d89750fdc85d64d9c29b5bebe1b08ffdba69db14c0.js` contains GraphQL type names `McpServerRegistration`, `McpBackingReference`, and `McpServerBackingResource`. these names do not establish HTTP methods, routes, request bodies, or response shapes for `/mcp/api`. other matches contain the MCP Hub launcher label and documentation links.

## limits

there are no implemented successful operations or writes. the error name is a local convention, not a recovered Foundry error name. the service uses no store data because the corpus does not identify a data operation to implement. the existing `/fossantir/mcp` service remains separate.

verify the boundary with `curl -i http://localhost:5414/mcp/api` and `curl -i http://localhost:5414/mcp/api/ri.mcp.main.server.missing`. both should return 404 rather than the generic successful stub.

## scope

status: out of scope for `/mcp/api` REST calls, which remain a 404 boundary. the `/workspace/mcp-hub-app` frontend uses GraphQL gateway operations (`server/services/mcp-hub.ts` and `server/services/mcp-hub-queries.ts`) along with `/code/api/local-dev-access/palantir-mcp/v2`, `/control-panel/api/environment/is-itar`, `/language-model-service/api/model-management/models`, and `/code/api/security/gitToken`; see `docs/apps/mcp-hub-app.md`.

# mcp-hub-app

`/workspace/mcp-hub-app` is the MCP Hub application for configuring pltcorp MCP (local IDE integrations for Claude Code, Cursor, Codex, Continue, VS Code, Windsurf, Cline, and Gemini CLI) and managing Ontology MCP servers and Codex plugins.

## shell and client contract

the shell `server/shells/mcp-hub-app.html` loads entrypoint `mcp-hub-app` (`e402ce6947a592a07f4aea8531e93efa51d87e299f2ccfb53dce8464fee1369b.js` and shared Ontology MCP bundle `472308d3fcafabd56908cdf071969ac16a8cabcc1a63f07aa6dfe46c6e48d37f.js`).

in `x-workspace-page-environment-data`:
- `applicationRoutes["mcp-hub-app"]` is set to `"/workspace/mcp-hub-app"` so React Router's `basename` (`getAppRoute("mcp-hub-app")`) resolves all `/workspace/mcp-hub-app/*` routes.
- `enabledFeatureFlags` includes:
  - `8a454ed9-c978-4f4a-b106-1018b91c6df2` (AIP Agent Studio in-platform agent cards)
  - `d4053cf0-7331-4915-98b1-92c2861cf5c8` (Compute Modules card)
  - `77e5b49b-7094-41cf-9a25-88cf43433b3f` (Ontology MCP tabs and routes)
  - `233b5b1a-7873-4e68-852e-7ae6545377e1` (Ontology MCP registration resource model and Codex Plugin tabs)
- `endpoints.stemmaGit` is set to `"https://localhost/stemma/git"` so `CodexPluginVersion` passes its HTTPS origin check when generating `codex plugin marketplace add` and `codex plugin add` commands.

## routes

- `/workspace/mcp-hub-app` (`?tab=overview`): Overview tab with IDE setup instructions (`claude_code`, `cursor`, `codex`, `continue`, `vscode`, `windsurf`, `cline`, `gemini_cli`), API key / OAuth token generation, and LLM proxy model cards.
- `/workspace/mcp-hub-app?tab=ontology-mcp`: Ontology MCP server registrations table with search and the "Create Ontology MCP" modal.
- `/workspace/mcp-hub-app/legacy-mcps`: Legacy Developer Console application MCP list (`/workspace/mcp-hub-app/ontology-mcp/:appRid` for unmigrated `ri.third-party-applications.main.application.*` resources).
- `/workspace/mcp-hub-app/ontology-mcp/:rid/overview`: Ontology MCP registration overview card (with editable Markdown description), connection instructions, and the **Plugin** tab for Codex Plugin setup (`1. Setup` and `2. Version` with Git tag validation and `codex plugin` CLI commands).
- `/workspace/mcp-hub-app/ontology-mcp/:rid/tools`: MCP tools inspector with segmented filter for Default tools (7 built-in ontology/action/SQL tools) and Custom tools (2 custom action/function tools), search, tool annotations, and JSON Schema parameter trees.

## backend handlers

`mcp-hub-app` does not call `/mcp/api`; it uses GraphQL gateway operations and existing REST services:

- `POST /graphql-gateway/api/bulk` (`server/services/mcp-hub.ts` and `server/services/mcp-hub-queries.ts`):
  - `OverviewPageQuery` (`me.isAipEnabled`, `me.enabledModelFamilies`, `me.organization.rid`)
  - `McpServerRegistrationsQuery` (`mcpServers`)
  - `LegacyMcpContentQuery` (`searchThirdPartyApplications`)
  - `McpRegistrationDetailPageQuery` and `McpRegistrationPermissionsQuery` (`mcpServerRegistration`)
  - `McpDetailPageQuery` and `LegacyMcpPageQuery` (`mcpServer`, `thirdPartyApplication`)
  - `McpToolsPanelQuery` (`mcpServer.tools` and `backingResource`)
  - `CheckOntologyMcpRegistration` (`mcpServerRegistrationByBackingResource`)
  - `CreateOntologyMcp` (`createMcpServer`)
  - `UpdateMcpRegistrationDescription` (`updateMcpServerRegistration`)
  - `UpdateMcpSettings` and `UpdateMcpDescription` (`updateThirdPartyApplicationMcpSettings`)
  - `OntologyMcpApplicationScopes` and `UpdateOntologyMcpApplicationScopes` (`updateThirdPartyApplicationScopesV2`)
  - `CodexPluginPanelQuery`, `CodexPluginRepositoryQuery`, `CodexPluginVersionsPermissionsQuery`, `CodexPluginVersionsQuery`, `CodexPluginVersionQuery`, and `CodexPluginGitUserQuery` (`thirdPartyApplication` OAuth redirect URLs and `stemmaRepository` `tagsV2`/`refV2` with `.codex-plugin/plugin.json`, `.mcp.json`, `.agents/plugins/marketplace.json`, and `ciBuilds`)
- `GET /code/api/local-dev-access/palantir-mcp/v2` (`server/services/code-local-dev-access.ts`): returns `{ type: "allowed", allowed: {} }`.
- `GET /control-panel/api/environment/is-itar` (`server/services/control-panel.ts`): returns `{ isItar: false }`.
- `POST /language-model-service/api/model-management/models` (`server/services/language-model-service.ts`): returns available LLM models for the IDE proxy setup steps.
- `POST /code/api/security/gitToken` (`server/services/code.ts`): generates a Git token when copying the Codex Plugin install command.

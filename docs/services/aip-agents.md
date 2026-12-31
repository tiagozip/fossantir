# AIP agents service

`server/services/aip-agents.ts` serves the `AipAgentsService` operations under `/aip-agents/api/agents`. Agent profiles, versions, function settings, resource deployments and feedback metrics share one PostgreSQL KV record. Successful writes await that record, so a response means the new state is durable.

## Agent lifecycle

`POST /agents/create` and `/agents/create/v2` create version `0.1`. `POST /agents/{agentRid}/save` and `/save/v2` append versions and honor `expectedLatestSavedVersion`; a stale expected version returns a Conjure conflict. Each save clones its profile so a subsequent save does not overwrite an earlier version. `PUT version`, `version-metadata`, `version-history` and `published-version-history` read those stored versions, and histories accept offset `pageToken` plus `pageSize`. `PUT version-description` updates a real stored version and rejects an unknown version.

`POST publish` marks the latest saved version published, stores its description, and applies the bundle's `agentFunctionsPublishingConfigUpdate` shape (`generalConfig` and `getAgentCompletionFunctionConfig`). Its response includes the resulting function details. `DELETE agentFunctions` disables the stored function configuration. `GET agentFunctionsDetails` reads it back. These routes manage function metadata; they do not publish an executable spec to function-registry.

## Deployments, metrics and dependencies

`PUT resource-deployments` applies deduplicated add/remove sets and `GET agent-resource-deployments` returns the stored result. Session creation and positive or negative feedback update aggregate and per-deployment counters; both metric GET operations read those counters.

`PUT /agents/resource-dependencies` derives dependency records from an inline profile or a selected stored agent version. `PUT /agents/{agentRid}/reregister-agent-fds` validates the requested version, derives that version's dependencies, and replaces the agent's edges in the shared persisted dependency graph used by foundry-dependency-service. The response includes function details plus the derived and registered dependency RIDs.

The success envelopes are inferred from the shipped client because no captured AIP Agents response bodies exist. The request field names and methods come from the `AipAgentsService` Conjure bridge and agent-studio call sites in the bundle.

# AgentHealthService

All seven operations run under `/magritte-coordinator/api`. The existing Magritte registry owns agent records, so `/agents` registration and the health service share the saved last-heartbeat timestamp.

Both heartbeat endpoints accept `agentId` (also `agentRid`) and update last-seen time. Missing agents return not-found; banned agents reject heartbeats. Health derives HEALTHY or UNHEALTHY from last-seen time and timeout, including agent/explorer subservice states. A disabled or banned agent is unhealthy even if its heartbeat is still fresh. Re-enabling restores health if the last heartbeat is still within the timeout. Batch POST accepts an array of agent IDs, omits missing IDs, returns an empty map for an empty array, and rejects non-string entries. GET batches every registered agent. Configuration reads the existing KV store key `magritte-coordinator/agent-health-config` with local interval/timeout defaults.

Banned status includes a `bannedInfo` union array consumed by the client. Local registration can set the banned flag; no remote policy engine is consulted. Subservice and heartbeat bodies are inferred, with no captured response available. `server/test/agent-health.test.ts` dispatches through the router, checks timestamp persistence and banned heartbeat rejection, and changes the saved timeout to verify that health changes without losing the last-seen timestamp.

The batch contract test also registers an idle agent, checks that GET includes its unhealthy status alongside the healthy agent, and verifies that POST excludes both an unrequested registered agent and an unknown ID. The targeted probe and traced contract run verified all seven health operations on `magritteCoordinatorApi`, including both methods on `/batch/agent/healthstatus`.

AgentTelemetryService resolves the session and container registered by heartbeat and derives metric metadata from the shared telemetry ring. The local heartbeat telemetry envelope is inferred.

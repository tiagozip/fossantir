# AgentTelemetryService

The client in `c3a03945...js` uses `magritteCoordinatorApi`, not the unresolved endpoint in the old inventory. Both operations are implemented by `server/services/magritte-coordinator.ts`.

- `GET /agent/telemetry/{agentId}/details` returns `{details}` from that registered agent's heartbeat telemetry, including `containerRid` and `sessionId` when supplied. Unknown agents return 404.
- `GET /agent/telemetry/metrics-metadata` returns `{metrics}` keyed by metric name, deriving kind and tag keys from the shared telemetry rings for registered agents. Reports with the same metric name and kind contribute a union of tag keys, across series from one agent as well as across agents. Deleting a reporter removes its contribution.

`server/test/agent-telemetry.test.ts` dispatches through the router, writes heartbeats for two agents, checks session isolation and replacement, verifies metadata accumulates gauge and counter metrics, and confirms deleted agents no longer contribute metadata or expose session details. A targeted probe and traced contract run verified both GETs on `magritteCoordinatorApi`, with shared-memory reads for session details and metric metadata. No tenant response capture exists; heartbeat registration fields are inferred locally.

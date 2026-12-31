# persistent service state

Small service-local stores that do not warrant dedicated relational tables use the shared `kv` table through `server/lib/persistent-state.ts`. the helper hydrates maps and arrays during module load and writes JSON snapshots after mutations. this keeps lightweight inferred handlers restart-safe without adding migrations for every stub-shaped service.

The following service state now survives server restarts through `kv` snapshots:

- agent-engine sessions, idempotency keys, definitions, and specs
- code-assist-proxy workspaces, queues, and document state
- code-workspaces containers, versions, and deployments
- control-panel organization triage rules, administrator overrides, and admin-role member overrides
- codex-hub templates and template versions
- foundry-telemetry-service metric batches
- function-executor async execution records
- inbound-message-listener targets
- jemma builds and build statuses
- log-receiver retained log entries
- map-rendering-service stored renderer sets and defaults
- object-sentinel monitors, monitor events, mute state, published versions, and ownership/disable metadata
- object-set-watcher enabled watcher requests and websocket subscription counters
- objects-data-funnel snapshots
- provenance resource locators
- resource-renderer previews
- row-level-policy-service policies, namespaces, groups, group enablement, and dataset policies
- slate documents and custom resources
- stream-catalog queue transaction state, alongside the existing stream tables
- third-party-application-service applications and clients

The snapshot helpers are intentionally generic. services that already use explicit tables or store-level persistence should keep using their dedicated storage. services with high-volume state or query requirements should graduate from `kv` into their own migration.

Validation covered the affected handlers with the existing bun tests for agent-engine, code-assist-proxy, code workspaces, control-panel contracts, function executor, inbound-message-listener, jemma, log receiver, object-sentinel, object-set-watcher, objects-data-funnel, resource-renderer, row-level-policy-service, slate, stream worker, and third-party applications.

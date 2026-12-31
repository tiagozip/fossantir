# AgentInfoService and BootvisorHostInfoService

These clients use `/magritte-coordinator/api`. Agent records reuse the existing PostgreSQL-backed `magritte-coordinator/agents` registry; Bootvisor host heartbeats use `magritte-coordinator/bootvisor-hosts`.

AgentInfoService implements creation (`POST /agent` and `/agent/v2`), update/delete, enable/disable, Compass migration and migration status, public keys, agent/plugin versions, active RID listing, metadata, identity, and on-prem proxy configuration. Creation returns a JSON RID. Metadata and identity accept the client's `agentIds` map request as well as a bare array. Disabled agents remain addressable but are omitted from `/agents/rids`. Lifecycle mutations match their exact path lengths, so an unknown child of `/agent/v2` cannot register an agent.

Bootvisor heartbeat and ping require a registered agent, set its health timestamp, and persist the submitted host attributes. GET `/bootvisor/host/{agentId}` and POST `/bootvisor/host/bulk` read that state only for agents that still exist. On-prem proxy enabled/config intentionally reads live websocket tunnels from `server/services/on-prem-proxy.ts`, not heartbeats, because a healthy host is not necessarily connected to the proxy. Both routes filter connections by the same active-agent set; the configuration's `enabled` flag agrees with its host list, and unknown trailing route segments fall through.

The traced lifecycle test also checks that disabling a connected agent removes it from proxy configuration, enabling restores it, and deleting a migrated agent removes both its persisted record and Compass resource. The twelve AgentInfoService operations assigned in r12 all return 2xx with PostgreSQL or shared-memory activity in the operation tracer.

No captured responses exist, so field aliases (`agentId`, `agentRid`, `status`) are compatibility choices. `server/test/magritte-agents.test.ts` covers all seventeen listed AgentInfoService and BootvisorHostInfoService operations through the router and checks saved key, version, plugin, migration and host data in PostgreSQL.

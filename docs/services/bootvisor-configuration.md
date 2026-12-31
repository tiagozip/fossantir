# Bootvisor configuration

`BootvisorConfigurationService` is served under `magritteCoordinatorApi` at `/magritte-coordinator/api`.

- `GET|POST /bootvisor/{agentId}/config`
- `GET|POST /bootvisor/{agentId}/configuration`

The two path variants are aliases over the configuration stored with an existing Magritte agent. Writes preserve the submitted JSON object in Postgres through the existing Magritte agent store; reads return that agent's latest value. Unknown agents return `Magritte:AgentNotFound` and non-object configurations are rejected without changing the saved value. Posting an empty object replaces the configuration, rather than merging with its previous value. `server/test/bootvisor-configuration.test.ts` verifies both aliases and confirms the replacement in the persisted agent record. Router regression coverage also checks that deletion removes access to configuration. All four routes have successful r16 and r17 traces, with persisted writes and shared agent-memory reads. The r17 router regression checks replacement and persistence across both aliases.

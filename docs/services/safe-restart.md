# SafeRestartService

`POST /magritte-coordinator/api/agent/{agentId}/startRestartProcess` stores a restart request on the existing agent record. It begins draining if the agent has active syncs and immediate restart was not requested, otherwise enters stopping. Heartbeats can report starting, success or failure; after draining completes a heartbeat moves the agent to stopping. `POST /agent/restart-states` returns the discriminated state for known requested agents, and `/agent/{agentId}/resetRestartProcess` clears it. This records and coordinates intent, not an actual remote process restart.

The router test verifies reset removes the persisted restart request, not only its displayed state.

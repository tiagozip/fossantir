# AgentSessionService

`/agent-engine/api/sessions` is backed by the existing `server/services/agent-engine.ts` session store and model execution loop. The client uses `PUT /sessions/{sessionId}/snapshot` with an optional `consistencyKey`, `POST /sessions/{sessionId}/event` for synchronous message/stop events, `POST /sessions/{sessionId}/event/async` for queued turns, `PUT /sessions/{sessionId}/cancel` to change session status, and `PUT /sessions/metadata/by-filter` for filtered/paged metadata.

`server/test/agent-engine.test.ts` exercises all five operations with a local fake LLM provider, validates message text and async state transitions, filter pagination and cancellation status. The operation tracer reports live memory or PostgreSQL/network activity on each. The repository has no captured success responses for these operations; union variants follow the client code.

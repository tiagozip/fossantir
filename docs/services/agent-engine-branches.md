# agent engine branches

`/agent-engine/api/sessions` persists both the existing event-based sessions and branch-based state. A new session has a `main` branch with versioned message order, agent state, context items, tool calls, status and settings. The latest snapshot reads these records. The owner listing pages over sessions and deletion removes them.

Branch updates enforce expected version, insert/move/replace/remove user messages, replace message order and update agent state. Context item and tool call updates enforce expected versions and persist referenced child items. Starting a branch runs the existing agent turn loop over the last user message; stopping aborts an in-flight turn. These bodies and the status/result shapes are inferred from the client bundle; no captured API response is available. The branch execution runs synchronously locally rather than streaming over a WebSocket.

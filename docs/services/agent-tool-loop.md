# Agent engine tool loop

`server/services/agent-engine.ts` runs a tool-calling loop for every user message sent to a session. Routes and session shapes under `/agent-engine/api` are unchanged.

## Loop

1. Build the conversation from the session items and call the model through `completionChunks` in `server/lib/llm-completion.ts`, with the tool registry attached (`claudeChat.tools` for Anthropic providers, `gptChat.tools` for the rest).
2. Collect streamed text and tool calls. Text is written into the assistant message as it arrives.
3. Run all tool calls of one model turn in parallel and append the results.
4. Call the model again. The loop ends when a turn has no tool calls.

The iteration cap is 8. A session can lower or raise it with the `maxToolIterations` create-session argument, up to 25. Hitting the cap ends the assistant message with `terminated` and a `genericError` reason that names the cap.

## Tools

| name | backed by |
| --- | --- |
| `query_objects` | `pageObjectSet` from `object-set-service`, takes an `objectType` id or an `objectSet`, page size capped at 50 |
| `apply_action` | the `actions` service, `POST /actions/api/actionsV2` |
| `call_function` | the `function-executor` service, `.../functions/{rid}/versions/{version}/execute` |
| `run_sql` | `executeSqlQuery` from `foundry-sql-server`, one read-only statement, 100 rows |
| `search_docs` | keyword scan over `docs/**/*.md`, top 5 files with a snippet |

A tool failure never aborts the run. The error text goes back to the model as a `tool_result` with `is_error` set, so the model can correct the call. Unknown tool names and unparsable arguments are handled the same way. Output is truncated at 8000 characters.

## Session items

The assistant message keeps its existing shape: `parts` holds `text` and `toolRequest` parts (`id`, `name`, `input`), and `toolResults[id]` goes from `pending` to `complete` with `contextItemIds` pointing at the tool usage item.

Each call also adds two context items in `contextItemOrder`:

- `tool-usage`: `toolName`, `toolRequest`, and `toolResponse` as `loading` or `completed` with the result item id.
- `tool-result`: `toolUseId`, `toolName`, `isError`, `content`.

On the next user message the full history, tool calls and results included, is replayed to the model. A tool call with no recorded result is replayed as an interrupted error.

## Stop and cancel

The `@platform/stop` event and `PUT /sessions/{id}/cancel` set the run's aborted flag. The flag is checked while streaming and after each tool round. Tools that already started finish, calls that had not started return a canceled error, and the message ends as `terminated` with an `interrupted` reason. No further model request is made.

## Agent Studio sessions

`/aip-agents/api` sessions (`continue`, `continue/stream`, `v2/continue`, `continueAsync`) run the same loop through `runToolLoop` in `server/lib/agent-tools.ts`, driven by `server/lib/agent-session-run.ts`. The tools come from the agent profile instead of the fixed registry:

- an `action` tool (`typed.action.actionTypeRid`) applies that action type through `/actions/api/actionsV2`
- a `function` tool (`typed.function.functionRid`, optional `version`, default `latest`) executes the function through `function-executor`
- an object context tool (`typed.objectContext.objectTypes`) becomes a `query_objects` tool limited to those object types
- other tool types (commands, code execution) are skipped

Tool names are sanitized the way profile validation does it. A profile without tools gets a plain completion with no `tools` field. The chain of earlier nodes from the request's `parentNodeId` or `nodeId` is replayed as conversation history, so a second turn sees the first. `profile.maxToolIterations` caps the loop, 8 by default and 25 at most. Each recorded node keeps the executed calls in `result.toolCalls` (`name`, `input`, `output`, `isError`), which the client ignores.

## Not covered

- Tool schemas are fixed. Agent definitions do not yet choose which tools a session may use.
- The tool-usage item shape was inferred from the client bundle and not checked against a captured session.
- `apply_action` has no approval step.
- Tool calls in one OpenAI stream are matched by arrival order because the chunk adapter drops the call index.

# aip-agents and agent-engine

two base paths, two service files. `server/services/aip-agents.ts` owns `/aip-agents/api` and `server/services/agent-engine.ts` owns `/agent-engine/api`. agents, versions, sessions and per-version retention are persisted in the kv store and survive a restart. `/agent-engine/api` sessions are in memory.

## /aip-agents/api

contract read from the conjure tables in the bundles (`AipAgentsService`, `AipAgentsSessionsService`, `AipAgentsTerminalService`, `AipAgentsMediaService`). the agent-studio app code itself is only partly in the corpus, so response field names beyond the ones below are inferred.

agents
- `POST /agents/create` and `/agents/create/v2`: stores an agent with version `0.1`, returns `{ agent: { rid, profile, version, ... }, agentRid, rid, version }`. the client reads `m.agent.rid` and `m.agent.profile`.
- `POST /agents/{rid}/save` and `/save/v2`: appends a saved version (`0.1`, `0.2`, ...), returns `{ type: "success", success: { version, agent } }`. the client checks `type === "failure"`.
- `POST /agents/{rid}/publish` marks the latest saved version published.
- `GET latest-saved-version`, `GET latest-published-version`, `PUT version`, `PUT version-metadata`, `PUT version-history`, `PUT published-version-history`, `PUT version-description`.
- `PUT resource-deployments` takes `{deploymentsToAdd, deploymentsToRemove}` and `GET agent-resource-deployments` answers `{resourceDeploymentIds}` (deduplicated). `PUT /agents/resource-deployment-agents` answers `{agentRids, agents}`. `GET agentFunctionsDetails` answers `{functions, generalConfig, getAgentCompletionFunction}`, `DELETE agentFunctions` disables the function, `publish` accepts `functionConfig`/`generalConfig`. `metrics/provide-feedback` and `record-session-creation` feed `aggregated-metrics` and `metrics-by-deployment`. the function-details and metrics shapes are inferred from the agent studio bundle; `getAgentFunctionsDetails` and the metrics reads have no client call site.
- unknown agent rid returns a conjure 404 with `errorName: "Default:NotFound"`. `PUT /agents/validate-agent-profile` answers `{valid, result:{type:"success"|"failure", failure:{errors}}}` with typed errors (duplicate tool names, invalid names, command/code-execution/print-limit problems). `PUT /agents/resource-dependencies` derives objectType, mediaSet, function, actionType and command dependencies from the profile (`isBackedByRestrictedView` when the rid or flag says so). avatars: `POST/PUT /agents/{rid}/avatar` stores a data URI and returns `{avatarRid}`; `GET /agents/{rid}/avatar/{avatarRid}` returns `{avatar}`, falling back to a placeholder svg instead of 404.

sessions
- `PUT /sessions/{agentRid}/create`, `/create-sandbox`, `PUT /sessions/create` and `/create/v2` store a session and return `{ sessionRid, ...metadata }`.
- `PUT /sessions/history` and `PUT /sessions/{agentRid}/history` return `{ sessions, nextPageToken }`. each session has `sessionRid`, `version`, `title`, `createdAt`, `lastUpdatedAt`, `messageCount`, `activeExecutionIds`.
- `GET /sessions/{rid}/metadata` returns `{ sessionMetadata }`, `PUT title`, `DELETE` variants remove the session, `GET agent` and `inline-agent` return the agent view.
- `GET /sessions/v2/{rid}/get-session` returns `{ session, sessionMetadata, sessionTree: { nodes: {}, rootNodeIds: [] } }`.
- continue, continue/stream, v2/continue, continueAsync, suggestions and execution status call the first model in the language model catalog (`answerText`/`completionChunks`). with no model configured they answer 422 `Default:FailedPrecondition`. `continue/stream` streams raw text as `application/octet-stream`. `PUT /sessions/history` and `PUT /sessions/{agentRid}/history` return sessions newest first, limited by `pageSize` or `limit`; the response envelope is inferred, no capture exists.

skills (`AipSkillsService`, reached through the `aipAgentsApi` key, handled in `server/services/aip-agents.ts`, persisted in the kv table and registered as compass resources of type `aip-skill`)
- `POST /skills/create` takes `{parentFolder, compassName, skillContent: {name, whenToUse, skillText}}` and returns `{skill: {rid, version, content}}`. versions are `0.1`, `0.2` and so on, and one counter covers every branch of a skill.
- `GET /skills/{rid}/latest` and `PUT /skills/{rid}/v2/latest` return `{skill}`. `PUT /skills/{rid}/version` takes `{version}`.
- `POST /skills/{rid}/save` and `/v2/save` take `{updatedSkillContent, expectedLatestSavedVersion}`. a stale version answers 409 `AipAgents:ConcurrentSkillModification`.
- `PUT /skills/{rid}/version-history` and `/v2/version-history` take `{pageSize, pageToken}` and return `{versions: [{version, createdBy, createdAt}], pageToken}`, newest first.
- the v2 endpoints take `branch`, either `{type: "defaultBranch"}` or `{type: "nonDefaultBranch", nonDefaultBranch: {branchRid}}`. a branch without its own version answers 404 `AipAgents:SkillNotOnBranch`, which makes the client show the default branch version with a notice. the first save on a global branch adds the skill to it and leaves the default branch and the compass description alone. branch history lists the branch versions and the default branch versions up to the one it started from.
- `POST /skills/{rid}/v2/rebase` takes `{branch}`, merges the default branch into the branch field by field, and answers 409 `AipAgents:ConcurrentSkillModification` when both sides changed the same field. no shipped screen calls it, so its request is inferred. sending `updatedSkillContent` fields resolves the conflict. merging a branch into the default branch is not implemented, because global branches have no merge yet.
- the graphql gateway maps `aip-skill` resources to the `AIP_SKILL` type, so `SkillOptionsSearchQuery` and `SkillOptionsResolveQuery` work. `globalProposal` answers `SkillDeployabilityChecksQuery` and `OntologyDeployabilityQuery` with a proposal branch, base branch `master` and no resource checks.

terminal: `GET /terminal/supported-models` and `PUT /terminal/supported-models-v2` list the language model catalog (`{models, modelRids}`), terminal sessions continue through the model too. media: `submit-for-semantic-search`/`submit-to-be-de-indexed` record documents, `get-document-extraction-mode` answers `{extractionMode:{type}}` and `extract-document` answers `{content:{type:"ocr"|"unstructured", ...}}` with placeholder or submitted text (it does not read `media-sets` bytes).

## /agent-engine/api

`AgentDefinitionService`: `POST /definitions`, `GET /definitions/{rid}`, `POST /definitions/batch/definitions`, `POST/GET /definitions/{rid}/specs/{version}`, `GET latestSpec`, `POST specs/getAll`. unknown rids return `AgentEngine:DefinitionNotFound`, `SpecNotFound` or `SessionNotFound` with 404.

`AgentSessionService` is in `server/services/agent-engine.ts`, covered by `server/test/agent-engine.test.ts`.

- `POST /sessions` returns `{ id }` and honors `idempotencyKey`. the creating user is `currentUser().id`.
- `PUT /sessions/metadata/by-id` returns `{ sessions: { [id]: metadata } }` and skips unknown ids. a session created by another user comes back as `redactedSessionMetadata` with only `sessionId` and `created`.
- `PUT /sessions/metadata/by-filter` accepts every filter variant by reading the criteria (`agentDefinitionRid`, `trustedAgentRid`, `specVersion`, `callerRid`, `userId`) from `filter[filter.type]`. results are newest first, paged by `pageSize` and `pageToken` (an offset), and `nextPageToken` is `null` on the last page.
- `PUT /sessions/{id}/snapshot` returns `available` with the context items, `agentState` and a `consistencyKey`, or `behind` when the requested `sequenceNumber` is ahead of the session. `sequenceNumber` goes up on every change, which is what the client uses to drop stale snapshots.
- `POST /sessions/{id}/event` and `/event/async` take `{ id, event: { type, payload } }`. sync waits up to 30 s and returns `handled` or `timedOut`, async returns `accepted` with a `consistencyKey`.
- `PUT /sessions/{id}/cancel` aborts any run and sets the status to `canceled`.

### run loop

`@platform/send-user-message` appends a user message and a `generating` assistant message, then queues a turn for the session. turns on one session run one at a time. the turn picks the model from `arguments.model` (a catalog apiName), falling back to the first model in the catalog, and sends the stored user and assistant turns through `completionChunks`. text is written into the assistant message as it streams, so snapshots show partial replies. the message ends `completed`, or `terminated` with reason `interrupted` after `@platform/stop` and `genericError` when the provider fails. with no model configured the agent says so and completes. other event types are stored as context items without running the agent.

the agent has no tools, so `toolResults` is always empty and the spec's tools, instructions and model settings are not read.

## agent studio app (`/workspace/agent-studio-app`)

the shell is `server/shells/agent-studio-app.html`. checked in a headless browser: create, edit and save (v0.1 to v0.2), publish, the view routes (`/view/latest/<rid>`, `/view/saved/<rid>/v0.x`), the versioning, usage, evaluation and monitoring tabs, chat, session history after a reload and conversation retention.

- agents are compass resources of type `aip-agent`. versions are strings inside the server and `{major, minor}` objects on the wire. input accepts either.
- `latest-published-version` answers `{}` for an agent that was never published.
- session metadata (`get-session`, `/sessions/{rid}/metadata`) carries `agentRidWithVersion: {agentRid, version}`. the client merges metadata into its session state, and without this field the view-mode header and overview stayed on a skeleton after the first message.
- sending a message calls `continue/stream`, which streams the first language model in the catalog. with none configured it answers 422 `Default:FailedPrecondition`. a plain chat has no tool steps, so `aipAgentHandoffOverviewV2.handoffSequence` is `[]`.
- the graphql gateway resolves `aipAgent`, `aipAgentResourceDeploymentsForAgent`, `agentVersionsPage`, session time to live (`sessionTimeToLive`, `sessionTimeToLiveConfigs`, `updateAipAgentSessionTimeToLiveConfig`) and the nested agent fields from the same state. the persisted query texts are in `server/data/agent-studio-queries.json`, built by `scripts/agent-studio-queries.ts` from the bundle.
- retention defaults to `ONE_DAY` and is stored per version. the edit page offers 24 hour and indefinite. the client writes the choice into the agent profile on Save and only calls the time to live mutation from the custom retention list, which the page does not show for a fresh agent, so the per-version configs list stays empty.
- the Evaluation tab asks function-registry for `/functions/{rid}/specs/{version}` and gets 404 until the agent has a published function spec. that is the client's "not published yet" state.

## not done

an agent without tools has empty tool steps and structured outputs; with tools the terminal `handoff/...` routes return the saved tool outputs, see `docs/services/aip-agents-terminal.md`.

the agent studio shell is not in `server/shells` and `/workspace/ai-fde` needs chunk 96855, which is not in the bundle corpus, so the handlers were checked through the real server with authenticated requests and `server/test/agent-engine.test.ts`, not through a rendered screen.

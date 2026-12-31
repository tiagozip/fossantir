# ai-fde

## TaskService

`GET /ai-fde/api/task/agent/{agentId}/running-tasks` returns `{ runningTasks }` from active agent-engine sessions owned by the caller and matching the definition or trusted-agent RID. `GET /ai-fde/api/task/{runId}/status` reads the corresponding assistant context item, returning `{ runId, sessionId, status }`. The local run identifier is the assistant context-item id; status uses the engine's `generating`, `completed` and `terminated` variants. Unknown or other users' runs return 404. Both operations reuse the engine's persisted session store, with running state held by its real execution loop, rather than inventing an independent task store.

The client bundle `bf32e497…js` pins both GET paths and reads `runningTasks`. No captured status body exists, so the item envelope is inferred locally. `server/test/task-service.test.ts` starts actual engine work against a local model fixture, checks running-to-completed transitions, user/agent isolation, and the generated reply. Traces show shared agent-engine memory reads for both calls.


`aiFdeApi` at `/ai-fde/api`. handlers live in `server/services/ai-fde.ts`, state in `server/lib/ai-fde-store.ts`. state is one json document in the `kv` table under namespace `ai-fde`, loaded at startup and flushed after each write.

the client classes are in `c3a03945b2e0ad60f7095822dce9d64fe2fddd0b519d607cf83706766bf7bbea.js`. the request paths and argument names below come from there. response shapes marked inferred are read off the code that consumes them, and the chunk that calls the list and contents endpoints is not in the corpus.

threads belong to the signed in user. another user's thread answers 404. versions are integer strings and every write that changes a thread raises the version by one. thread, user and enrollment lookups use shared in-process maps backed by the persisted document; the REST tests exercise reads after writes.

## threads

| method | path | notes |
| --- | --- | --- |
| GET | `/threads/user-threads` | query `beforeTimestamp`, `desiredPageSize`. returns `{threads}`, inferred |
| GET | `/threads/user-threads-v2` | query `applicationType`, `pageSize`. returns `{threads: [{type: "full", full}]}`, inferred |
| POST | `/threads/create` | body `threadName`, `contextItems`, `agentState`, `applicationType`. returns `{threadId, metadata}` |
| GET | `/threads/{id}/metadata` | metadata with `threadVersion` at the top level, as `DJ` reads it |
| GET | `/threads/{id}/metadataV2` | `{type: "full", full}` |
| PUT | `/threads/{id}/update` | body `currentVersion`, `itemIdsInOrder`, `itemsToWrite`. returns `{metadata}` |
| PUT | `/threads/{id}/metadata` | body `currentVersion`, `threadNameModification`, `agentStateModification`. agent state keys are merged. returns `{metadata}` |
| GET | `/threads/{id}/contents`, `/contentsV2` | all reachable context items |
| PUT | `/threads/{id}/contentsV3` | body `pageSize`, `pageToken`, offset based paging |
| POST | `/threads/{id}/fork` | body `forkFrom`, a top level item id, `threadName`. copies items up to and including `forkFrom` with their children. returns `{forkedThreadId, metadata}` |
| DELETE | `/threads/{id}/delete-thread` | optional `currentVersion` check |

`itemsToWrite` entries carry `contextItemId`, `typeAndVersion`, `content`, an array whose first element is the serialized item, `fallbackMessages` and `childContextItemsOrder`. items not reachable from `itemIdsInOrder` through child links are dropped on update.

## settings and admin

| method | path | notes |
| --- | --- | --- |
| GET, POST | `/settings` | POST takes per section unions, `{type: "unchanged"}` or `{type: "modification", modification}`. skill configs and model selection merge, attribution sets or clears `defaultProjectRid` |
| GET, PUT | `/enrollment-settings/{rid}/promoted-skills` | body `{skills}`. PUT needs an admin |
| GET, PUT | `/enrollment-settings/{rid}/model-settings` | `mainAgentModelCategory` of FAST, BALANCED or SMART, the field name is inferred. PUT needs an admin |
| GET | `/enrollment-settings/promoted-skills/resolved` | `{skills}` of the fossantir enrollment, keyed by skill rid. the client drops entries whose resource answers 403 or 404 |
| GET | `/enrollment-settings/main-agent-model-category/resolved` | `{modelCategory}`, BALANCED by default. the client maps FAST, BALANCED and SMART and ignores anything else |

the tenant captures of `/settings` and the two resolved endpoints are not in the repo. the shapes follow the client readers, `resolvePromotedSkills`, `resolveMainAgentModelCategory` and the user settings reader, which takes `skillEnablementSettings.skillConfigs`, `attributionSettings.defaultProjectRid`, `modelSelectionSettings` with `fast`, `balanced`, `smart` and `initialMainAgentModelCategory` as `{type: "override", override: "SMART"}` or `platformDefault`, and `bulkToolApprovalSettings`. a 2026-11-22 headless browser pass of `/workspace/ai-fde` loaded all three with 200 and logged no errors about them, and `settings and resolved bodies match the client readers` in `server/test/ai-fde.test.ts` covers them.

| method | path | notes |
| --- | --- | --- |
| POST | `/admin/load-lost-markings`, `/admin/remove-markings` | body `{requests: [{userId, threadId}]}`, answer `{responses}` in request order. a thread the caller owns answers `{type: "success", success: {lostMarkings}}`, a list of marking id lists. an unknown thread, or a `userId` other than the caller, answers `{type: "failure", failure: {threadId}}`, which the client reports as "thread security could not be parsed or the current user is not an editor". `remove-markings` clears a thread's markings for an administrator and fails for anyone else. no client screen calls it |

unknown paths answer 404 `AiFdeService:EndpointNotFound`.

## thread markings

every write to a thread looks for rids in the written context items and agent state. the markings those resources carry, inherited ones included, are stored on the thread when its owner holds them at that moment. a marking the owner does not hold is skipped, since the data behind it was never shown. a fork copies the markings of its source.

`lostMarkings` lists the stored markings the owner no longer holds. while there are any, the thread is `AiFdeRedactedThreadMetadata` in graphql and `{type: "redacted"}` in `metadataV2` and `user-threads-v2`, its contents are empty in graphql, and every other thread endpoint except delete answers 403. access returns with the marking. threads written before this carry no markings until their next write.

## graphql

`aiFdeResolvers` is spread into the resolver table of `server/services/graphql-gateway.ts`. context item `content` returns the first element of the stored array, which is the object the client parses. fallback message contents are converted to the typed union members the fragments select, such as `AiFdeTextMessage` and `AiFdeToolUsageMessage`. `contextItemsV2` pages by `pageSize` and `pageToken`, an offset, and answers `nextPageToken` null on the last page. the gateway hands the field arguments to `contextItemsPage`. `deleteAiFdeThread` returns false when the version is stale.

## blocked on missing chunks

- the REST thread lists, `/threads/user-threads` and `/threads/user-threads-v2`, have no caller in the corpus, only the client class. the app uses graphql `aiFdeThreadsV2` through `AvailableThreadsQuery` instead.
- `get` and `setModelSettings` are called only by the control panel AI FDE extension, `AI_FDE_EXTENSION_DEFINITION` in chunk 68160, which lazy loads module 775801. on 2026-11-22, `/workspace/control-panel/ai-fde` failed with `ChunkLoadError: Loading chunk 9910` and showed "An error occurred while loading these settings", so the `mainAgentModelCategory` body field cannot be checked.

## not covered

language model calls and the agent engine are separate services. `AipSkillsService` is served on `aipAgentsApi`, see `docs/apps/aip-agents.md`.

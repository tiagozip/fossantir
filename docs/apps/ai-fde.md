# ai-fde

app route `/workspace/ai-fde`, shell `server/shells/ai-fde.html`. the backend is `aiFdeApi` at `/ai-fde/api`, documented in [services/ai-fde.md](../services/ai-fde.md).

## what renders

the shell loads and the common sidebar renders, along with the "AI FDE" header, "New session", the settings and "Modes" controls and an empty prompt box ("No models available", which comes from `language-model-service`). the app's own lazy chunks are not in the corpus, so the thread list, chat and settings screens do not draw.

a headless load of `/workspace/ai-fde` on 2026-11-22, with the on-demand fetch disabled, requests five chunk files that return 404 and raise `ChunkLoadError`:

| webpack id | file |
| --- | --- |
| 96855 | `85ae800075a9d8d62ca2478691e1ea12c79c95ae0c40ebfb71c509a7f27a7cde.js` |
| 57735 | `bbba98d06edc8d1d6a7175351c27c929f53ddb7590b6bed24bdb42a1cb79e88f.js` |
| 54748 | `10e321385b5200a3fae90851c905db7b877a2f352fb84c23d7315b514ef573c6.js` |
| 53707 | `87d75d0248208de4c53b7d963a09ac3f0e9f768f38f0de50cd82c6a8702c41a9.js` |
| 60388 | `ad4ef3dceebb2b9dda7aff8de593f9f88a722cab47fcaf90720c6d4d68ce9c5d.js` |

all five are listed in `docs/reference/unfetchable-chunks.json`, so the tenant answers them with 503 and they cannot be added to a shard. a fresh headless pass on 2026-11-23 against `PORT=6273` confirmed the same five 404s. the calls the shell does make are `POST /checkpoints/api/checkpoints/configuration/getConfigsV5`, `POST /people/api/personal/get-favorites`, `GET /ai-fde/api/settings`, `GET /ai-fde/api/enrollment-settings/{main-agent-model-category,promoted-skills}/resolved`, and the `AvailableThreadsQuery`, `LanguageModelsV4Query`, `PrincipalQuery`, `CustomerDataSupportedQuery`, `WorkspaceSidebarQuery`, `ShellSidebarQuery`, and `SidebarWithPanelQuery` GraphQL queries. all of those return 200 from real handlers with no `[stub]` lines. the remaining broken UI is therefore a client corpus gap, not a missing backend route. an earlier note counted ten chunks and named `a4941b03…7087`, which is in the corpus and does not 404 now.

this is a corpus gap, not something a handler can fix. once the chunks are present the handlers below are what the client will call.

## what is implemented

the contract was read from `c3a03945b2e0ad60f7095822dce9d64fe2fddd0b519d607cf83706766bf7bbea.js`, which holds the `AiFdeThreadService`, `AiFdeSettingsService`, `AiFdeEnrollmentSettingsService` and `AiFdeAdminService` clients plus the GraphQL documents for threads.

- chat sessions are threads. the GraphQL gateway serves `createAiFdeThreadV2`, `aiFdeThreadV2`, `aiFdeThreadsV2` and `deleteAiFdeThread` from `aiFdeResolvers`.
- saving a session goes through `updateThread` and `updateThreadMetadata` with an optimistic version, and a stale version answers 409 `AiFde:ThreadVersionMismatch`.
- forking a session, user settings for skills, attribution and model selection, and enrollment settings for promoted skills and the main agent model category, are all stored in postgres through the `kv` table.

verified by `server/test/ai-fde.test.ts`, by curl against a running server including a restart, and by a 2026-11-23 Playwright chromium pass that loaded `/workspace/ai-fde` with no `[stub]` lines. the thread list, chat and settings screens are still unverified in-browser because the missing chunks prevent them from mounting.

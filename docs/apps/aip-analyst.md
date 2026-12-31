# aip-analyst

`aipAnalystApi` maps to `/aip-analyst/api`.

contract source is `bundles/frontend/1c0f006df60781e3bafc8d57076c84e425919152d75ed6aab2e89d47a10dd796.js`. it contains `AipAnalystAnalysisService` and `AipAnalystGroupSkillsService`.

implemented analysis routes:

- `POST /analysis/create` returns `{analysisRid}`. the client supplies `analysisName`, `folderRid`, `workshopRid`, and `markings`. creation starts at version 0, as required by the client's first save.
- `POST /analysis/update` accepts `analysisRid`, `expectedLatestVersion`, and `analysisContent`, then returns `{analysisVersion}`. stale writes return 409.
- `GET /analysis/get/{analysis}/{analysisVersion}` and `GET /analysis/get-latest/{analysis}` return stored versions. unknown analyses or versions return Conjure-style 404 errors.
- `POST /analysis/version-history` returns `{values, nextPageToken}` in descending version order. it pages with `pageToken` and `pageSize`, and the next token is the offset of the following page.

implemented group routes live under `/aip-analyst/api/group-skills/{enrollmentRid}`, the path the client builds from `AipAnalystGroupSkillsService`. they include `/groups/skills`, `/groups/skills/set`, `/groups/list`, `/groups/metadata`, and `/skills/groups`, all using POST.

only `getGroupSkills` (`POST /groups/skills`) is actually invoked by the shipped client. the `AipAnalystGroupSkillsService` class also declares `setGroupSkills`, `listGroupMetadata`, `getGroupMetadata` and `getGroupsForSkills`, but grepping the whole corpus shows no call site for any of them, so they are dead client methods. the server keeps them for completeness: `/groups/skills/set` answers 204, `/groups/list` and `/groups/metadata` return empty pages, and `/skills/groups` returns `{groupsForSkills:{}}`. nothing on any live screen reads them.

the live path is the skills composer. on load it runs the `AipAnalystGroupSkillsContext` graphql query for `me.groupsIncludingTransitive {id name}` and `me.organization.enrollment.rid`, then calls `getGroupSkills(enrollmentRid, {groupIds})` for the user's groups. the reader expects each entry as `{target:{skill:{skillRid}}, enabled}`: it reads `entry.target.skill.skillRid` and `entry.enabled`. the server returns exactly that shape. for this to fire, the gateway now gives `me.groupsIncludingTransitive` the built-in `Everyone` group and the enrollment an `rid` (`ri.multipass..enrollment.0000`, exported as `ENROLLMENT_RID`). the `Everyone` group on that enrollment inherits the seeded `flights-ops-briefing` skill as a group-level default, so the composer shows a real group-inherited skill instead of an empty list. a browser check on port 6216 confirmed the composer fetches the group skills with no page or console errors and parses the `target.skill.skillRid` shape.

`setGroupSkills` normalizes whatever it is sent into the reader shape before storing, accepting a bare rid string, `{skillRid}` or the full `{target:{skill:{skillRid}}, enabled}`, so a future client that does call it round-trips cleanly. the `getGroupSkills` reader shape is verified against the client bundle, not inferred. the setter body remains a best-effort superset because no client calls it.

analysis versions are stored in the postgres table `aip_analyst_versions`, created by migration `065_aip_analyst.sql`. the service mirrors them in memory at startup so graphql reads stay synchronous. group skills are stored in `aip_analyst_group_skills`. both survive a page reload and a server restart. a browser check on a fresh database confirmed this for the analysis name, its versions and the group skills.

`POST /analysis/create` registers a compass resource of type `aip-analyst-analysis` in the requested folder. the rid is `ri.aip-analyst..analysis.<uuid>` with an empty instance, because the captured compass registry matches `aip-analyst..analysis` to decide the icon, the type label and the open url. an unknown folder returns 404 and a blank name returns 400. renaming goes through the compass rename route, and the stored name follows it. the analysis browser and the Files app both show the new name.

## what a saved analysis keeps

a saved version holds the prompts and the settings the client sends. the client serializes only stored context items, so assistant text answers are not part of a saved version. the save dialog says "tool calls and AI responses will be reloaded with the latest data when this analysis is opened", but a reopened analysis showed the prompts with no answers and sent no model request. the browser check used a local stub provider. the cause sits in the client bundle, and this service cannot fix it. it is not resolved.

## graphql contract

the client reads saved analyses through graphql, not through the rest routes. `resourceMetadata.resource` resolves to `AipAnalystAnalysis` in [graphql-gateway.ts](../../server/services/graphql-gateway.ts). `latestVersion`, `version(version:)` and `versions(pageToken:, pageSize:)` come from `analysisVersionView` and `analysisVersionsPage` in [aip-analyst.ts](../../server/services/aip-analyst.ts). the stored `analystAnalysisContentV1` is flattened into the graphql shapes. `objectTypeGroupRids` becomes `objectTypeGroups`, `compassProjectRids` becomes `projects`, `modelRid` becomes `languageModelRid`, and only `frontendContextItem` entries are returned.

`SearchAnalysesQuery` contains string literals, so the bundle ships it with single quotes and the generic indexer skipped it. [aip-analyst-queries.json](../../server/data/aip-analyst-queries.json) carries it, which fills the "My analyses" and "All analyses" panel.

`GetAipAnalystRuntimeConfig` reads `me.organization.aipAnalystRuntimeConfig.defaultSettings.modelSettings`, which returns `defaultModelCategory: "BALANCED"` and `modelCreatorPreferences: ["ANTHROPIC", "OPEN_SOURCE"]`. when none of the bundle's hardcoded default model RIDs exist in the catalog, the client falls back to `LanguageModelsByCreatorQuery` on `languageModelsV4` and resolves the Fast, Balanced and Smart categories to the first configured model matching `modelCreatorPreferences`.

## skills

`AipSkillsService` is mounted on `aipAgentsApi` (`/aip-agents/api`) and handled in [aip-agents.ts](../../server/services/aip-agents.ts). the seed registers `ri.aip-agents.main.skill.flights-ops-briefing` (`flights-ops-briefing`) as a compass resource of type `aip-skill` (`AIP_SKILL` in `searchResourcesV2`). the skills picker under Settings -> Skills lists `AIP_SKILL` resources from `searchResourcesV2`, adds selected skills to the analysis, and loads the skill preview from `GET /aip-agents/api/skills/{skillRid}/latest` alongside `SkillPreviewResourceMetadata`. `/aip-agents/api/skills/create`, `/save`, `/v2/save`, `/v2/rebase`, `/version`, `/version-history` and `/v2/version-history` persist versions in `aip-agents` kv storage and enforce `expectedLatestSavedVersion` with 409 on conflict. the v2 endpoints keep a separate line of versions per global branch, described in [aip-agents.md](aip-agents.md).

## search skills in folders

"Search skills in folders" opens the resource selector dialog. chunk 78725 (`57bb7c73...js`) is in the corpus, but the dialog's detail panel lazy-loads chunk 93671 (`be703a66...js`), which the aip-analyst runtime id map points at and which is not shipped. the same chunk id ships for other apps. `a5e66981...js` is the Vertex carbon renderer build of it, and it defines the same webpack modules the dialog needs (`451391`, `745570`, `205231`).

`bundleAliases` in `server/index.ts` serves `be703a66...js` from that donor file. [bundle-alias.ts](../../server/lib/bundle-alias.ts) rewrites its jsonp global `foundryVertexCarbonRendererPluginsJsonpFunction` to `foundryAipAnalystAppJsonpFunction`, and appends [aip-analyst-resource-selector.js](../../patches/aip-analyst-resource-selector.js). that patch copies four modules the donor needs but aip-analyst's other chunks lack (`49864`, `645549`, `647825`, `933414`, plus `220861`), each lifted verbatim from another shipped chunk. it also stands in for the About tab content module `727781`, whose chunks (`84296`, `81017`, `56270`, `99293`, `42380`) are not shipped. the stand-in shows the name, rid and type from `GqlAboutTabQuery`.

browser check on port 6327: Settings -> Skills -> Add skills -> Search skills in folders -> All projects -> Demo Project -> `flights-ops-briefing` -> Select adds the skill to "Your Skills", with the details panel showing the stand-in, and no new console errors. covered by `server/test/bundle-alias.test.ts`.

## header stand-ins

the saved-analysis header lazy-loads compass chunk `673a7876...js`, which is webpack chunk 30278. that chunk is not in the shipped corpus. [aip-analyst-resource-title.js](../../patches/aip-analyst-resource-title.js) is served for that hash through `bundleAliases` and renders the analysis name with a generic icon. clicking the name renames the analysis through `POST /compass/api/resources/{rid}/name`. the host passes `appIcon` as the string `aip-analyst-app`; the stand-in shows a generic `series-derived` Blueprint icon because the real app icon assets live in the missing chunk.

compass helper chunk `e8a0b43b...js` is webpack chunk 61959. it is also absent from the corpus. [aip-analyst-helper-contents.js](../../patches/aip-analyst-helper-contents.js) supplies module `838598` with a minimal `HelperContents` component so the View details panel and Share panel open instead of tripping `ChunkLoadError`. it displays the resource name and rid, and for Share explains that real sharing controls are not implemented yet.

## known limits in the client bundles

these screens need chunks that are not in the corpus, so the page shows its error boundary or the control stays disabled. they cannot be fixed in the server.

- the branch selector's "Create new branch" item lazy-loads chunk 77048 / `9c090588...js`, module `636736`, exporting `CreateGlobalBranchDialog`. that file is absent from the corpus, and the same dialog implementation was not found under `CreateGlobalBranchDialog` or `createNewBranchWithName` in other shipped AIP Analyst chunks. the runtime chunk id map in `9aede99a...js` also maps the earlier observed chunk 82959 to `5bd97fac...js`. `bundleAliases` now serves both missing hashes from a local stand-in at [aip-analyst-create-global-branch-dialog.js](../../patches/aip-analyst-create-global-branch-dialog.js). the branch taskbar also lazy-loads css chunk 7442 / `f13d1941...css`, so `bundleAliases` serves a blank stand-in at [aip-analyst-branch-dialog.css](../../patches/aip-analyst-branch-dialog.css). with those stand-ins in place, the dialog opens, posts `createGlobalBranchV3` through `/graphql-gateway/api/graphql`, and calls the host `onBranchCreated` callback with the returned branch rid. the global branch data is persisted by the existing graphql branch store, so newly-created branches appear in later branch selector searches and the app lands on the created branch without a chunk load error.
- "Create new skill" opens `/workspace/ai-fde/session/new?skill=true`, which is blocked on missing chunks in `ai-fde`.
- the title request after the first answer forces the `create-chat-title` tool via `toolChoiceMode: specific`. the server already forwards `tool_choice: specific` for this completion (`server/lib/llm-completion.ts`, both the OpenAI and Anthropic paths), so a tool-capable provider returns the tool call and the client renames the chat with no error. some providers ignore forced tool calls and reply in plain text, which used to make the client log `Failed to parse chat title response`. `completionChunks` now wraps both streams (`forceAnthropicToolUse`, `forceOpenAiToolCall`): when the request forces one named tool and the provider returns only text, the server holds the text back and emits it as a call to that tool. the arguments are the text parsed as JSON when it is an object, otherwise the first line with quotes and a `title:` prefix stripped, under the tool schema's first required string property, or its first string property, or `title`. the Anthropic path also reports `stopReason: tool_use`. covered by the two "plain text reply to a forced ... tool" tests in `server/test/llm-completion.test.ts`, which use a fake provider model whose name contains `plain` to ignore tool choice.

on-demand chunk fetch was disabled while testing this scope, so none of the missing chunks above were fetched.

## browser check on a fresh database

the check ran on port 7101 against the fresh database `fossantir_ver_1`, with a local OpenAI-compatible stub standing in for a model provider. it covered:

- sending a prompt, then saving it as an analysis from the dialog into the AIP Analyses folder
- a second version from the header save, the version menu listing V2, V1 and V0
- a stale save from a second tab, which shows the "Overwrite" state, and the overwrite path that saves the next version
- a reload, a server restart, and the saved analysis opening again with its name
- renaming by clicking the title, which calls the compass rename route
- the analysis browser: My analyses, All analyses, search, opening an analysis and New analysis
- the Files app: the analysis listed as "AIP Analyst Analysis", opening from its row, and moving it to the trash, which removes it from the analysis browser
- the analysis settings toggle "Include recent resources", which saves as `disableUserRecents` and persists after reload
- five parallel updates against one version: one returned 200 and four returned 409
- Export to Notepad and Export to Skill dialogs open without a page error

## screen loading on port 5582

`todo-aip-screens` fixes the startup `forEach` crash at `dd50d78e...js:4408:28664`. `UseModelQuery` shares hash `37f43a05...` with `LanguageModelsV4Query`. the gateway selects the former by hash and operation name. both read the admin-configured provider catalog (`server/services/language-model-service.ts`): with no provider enabled they return empty lists, and with one enabled they list its models.

- `languageModels` returns `LanguageModelV2` rows. each carries `rid`, `apiName`, `name`, `modelIdentifier`, `modelCreator`, `contextWindow`, `maxOutputTokens`, `lifecycleStatusV2` (active), `inputSpec` as `LanguageModelInputSpec_Completion` with `inputTypes` (`GPT_CHAT_COMPLETION` or `CLAUDE_CHAT`, plus `GENERIC_CHAT_COMPLETION`), `permissions`, rate limits, and a `function` whose `latestVersion.locatorV2` is `FunctionLocator_LanguageModel` pointing back at the model. `UseModelQuery` reads the model through that locator, and the composer only keeps models whose input types it knows.
- `languageModel(rid)` returns one of those rows, or null for an unknown rid.
- `languageModelsV4` filters on `modelOrigins` (only `PALANTIR_PROVIDED` lists models, since configured providers are served as provided models) and on the `GENERIC_CHAT_COMPLETION` input type, and pages with `pageSize` and an offset `pageToken`.
- with a provider enabled, the composer shows `Manual · <model>`, the model catalog lists it under pltcorp-provided models, and the compare page loads. `server/test/language-model-gateway.test.ts` covers it.

the shell injects `codeEnvironmentExecutorApi` as `/code-environment-executor/api` beside `compassApi`, so the bootstrap check no longer logs the missing endpoint. the path is served by the code executor, documented in [services/code-environment-executor.md](../services/code-environment-executor.md). the Code tool group is off by default and the user enables it in the Tools panel.

models come from providers that an admin adds under AI models, documented in [self-hosting/ai-models.md](../self-hosting/ai-models.md). with no provider enabled, the composer shows "No models available". with a fake OpenAI-compatible provider and a fake Anthropic provider on local ports, the composer streamed replies. no real paid provider was called. a multi-turn tool conversation against a live model is unverified.

run `PLAYWRIGHT_MODULE=<path-to-playwright> node scripts/aip-check/browser.cjs` against the dev server on port 5582. the check rejects new console errors and reports the existing endpoint error separately.

ported onto current main and rechecked with headless Playwright on port 5582 with no new console errors. main's newer gateway resolvers and query variants are preserved. the full server suite passed with 482 tests and no failures on a fresh database. Biome reports no errors on the changed service, gateway, test and query files.

branch creation was rechecked again on port 6274 against a fresh dedicated database. after creating `Debug branch`, the page switched into that branch context and showed the normal `Unsaved`, `Save as analysis`, `New Chat` and composer UI instead of a chunk error. the remaining console noise was the same generic localhost 404 and the intercepted missing-module warning from another optional path, not the branch dialog flow itself.

## saved answers in the client

the save path is `eP9` in `1c0f006d...js`. each tab goes through `eP6`, which writes only the items returned by the flattening serializer as `frontendContextItem` entries. that serializer keeps only context item types that register a `serializer` with `storedTypes`, and model answers do not register one. so the client never sends answers to `/analysis/update`, and the server has nothing to restore. a headless load on 2026-11-26 on port 6509 rendered the chat, the model picker and the save button with no `[stub]` lines; the only 404 is the intended folder probe.

## recheck on 2026-11-26

a headless load on port 7100 against the fresh database `fossantir_r10_aip_analyst_app_1` rendered the chat, the `Save as analysis` button and the model picker with a configured Claude model, and the server logged no `[stub]` lines. every backend call the screen makes now has a local handler, so the remaining gaps are the client-only ones listed in `docs/todo.md`: the missing `ai-fde` chunks behind "Create new skill", the About tab stand-in, and answers that the client never serializes. `scripts/aip-check/browser.cjs` used to wait for "No models available", which no longer shows once the model catalog returns a model, so it now waits for the save button and accepts either a model name or the empty label. it also takes `SHOT_DIR` for its screenshots.
the list of stored schemas in `1c0f006d...js` settles this. the `type` literals the stored items declare are `user-message-v1`, `error-message-v1`, `hidden-user-message`, `system-prompt` and tool items such as `vega-visualization-tool`, `code-execution-tool`, `time-series-tool` and `sub-agent`. there is no stored schema for assistant text, so the dialog's "reloaded" wording covers tool items only. the server keeps whatever the client sends: the test "every stored context item type round-trips in order for reopen" saves a user message, a visualization tool item and an error item and reads them back in order with their collapsed and input ids, through both graphql and `get-latest`.
## default save folder

the save dialog builds its default destination from `getHomeFolderV2` and then probes `GET /compass/api/resources?path=<home path>/AIP Analyses`. when the probe 404s the client creates the folder on save, but the 404 still lands in the console on every load. `server/services/aip-analyst.ts` now seeds a `compass-folder` named `AIP Analyses` (rid `ri.compass.main.folder.aip-analyses`) under the home folder when the service loads and no folder of that name exists there, so the probe resolves and the route sweeps with no console errors. `server/test/aip-analyst.test.ts` covers the path lookup and checks that an analysis created in that folder is returned by the GraphQL search used by the analysis browser.

## r11 landing screen recheck

Sweep `/workspace/aip-analyst` as-is; no analysis ID or replacement chunk is needed by the landing screen. The r11 sweep on an empty Postgres database rendered the shipped chat composer ("Save as analysis", "New Chat", "Ask me questions about your data") with no failed requests, chunk 404s, console errors or `[stub]` calls. A separate browser check created an analysis through `POST /aip-analyst/api/analysis/create`, then opened the analysis browser and found that exact title under "My analyses". The browser's Compass path lookup returned 200, and a repeat sweep with the analysis still in the database was also clean.

# language-model-service

file: `server/services/language-model-service.ts`, prefix `/language-model-service/api`. model management routes live under `/model-management`. the model list comes from `server/lib/llm-providers.ts`, and completions go through `server/lib/llm-completion.ts`.

## models

models come from two sources:
- 94 built-in models loaded from `server/lib/models-94.json`. these represent the default model catalog provided by the tenant. they have no execution backend; if the client attempts to use one (e.g. `GPT_4o`) in a playground without an overriding configuration, the server answers through the same completion pipeline as a configured model, with one canned text block that says no provider is configured.
- configured providers: entries an admin enabled under AI models (see [self-hosting/ai-models.md](../self-hosting/ai-models.md)). user models are merged with the built-in models.

- `rid`: `ri.language-model-service..language-model.<apiName>`
- `apiName`: `<provider id>-<first 10 hex chars of sha1(model id)>`. it is stable for the same provider and model id, and safe in a URL path.
- model family: `ANTHROPIC_CLAUDE` for anthropic providers, `GPT` for openai-compatible ones.
- `inputType`: `CLAUDE_CHAT` for anthropic models, `GPT_CHAT_COMPLETION` for openai-compatible ones, plus generic completion/chat/vision input types for configured models. this lets model catalog clients filter a tab for admin-added generic models alongside the built-in tab.
- `capabilities`: a `LanguageModel_CompletionModeCapability` with `LanguageModelStreamingCompletionMode`, which is what the composer streams with.
- `originInfo`: `PalantirProvidedLanguageModelV4Info` with `apiName`.
- `resolvedDetails`: `properties` as `CompletionLanguageModelProperties` (with `contextWindow` and `maxOutputTokens`) and `resolvedOriginInfo` as `PalantirProvidedLanguageModelResolvedInfo` with `modelFamilies`. without these the composer reports "<model> is not supported".

## what the client reads

- `getUsableModels` (GET `/models`, POST `/models`), `getViewableModels` (GET `/models/view`), and `/native-models` return `{ models: [...] }`. this list combines the 94 built-in models and user-configured ones mapped to the built-in shape.
- `getDefaultUsageAttribution` and `getUserUsageAttribution` return a conjure union. we return `{ type: "user", user: {} }`, which the client reads as "no project attribution".

## completion

`PUT /llm/v3/completion/{apiName}/streamCompletionChunk`, body `{ attribution, requestPriority, sessionId?, request }`. `request` is a union: `{ type: "claudeChat", claudeChat: {...} }` for anthropic models, `{ type: "gptChat", gptChat: {...} }` for openai-compatible ones, or the generic unions `generic`, `genericChat` and `genericVision` used by catalog playground surfaces.

the response is one JSON array, written as the upstream answers. each element is `{ type: "success", success: { type, [type]: chunk } }` or `{ type: "failure", failure: { serializableError } }`. the client parses it with `JSONParser` on `$.*`, so elements can arrive one at a time. a failure is logged on the server with the upstream message, and the key is never logged.

non-streaming completion is also supported at `PUT /llm/v3/completion/{apiName}`, which the model catalog uses. it accepts the same body and returns a direct JSON object of the requested union shape. configured models use the same provider streaming implementation internally and collect the text into a direct response; a built-in model with no matching provider goes through the same code with a canned chunk source (`unconfiguredModel` and `cannedChunks` in `server/lib/llm-completion.ts`), so `streamCompletionChunk`, `stream` and the plain sync call return exactly the shapes a configured provider would. a `claudeChat` request gets Anthropic style content blocks, anything else gets `gptChat` chunk choices. `server/test/llm-builtin-completion.test.ts` covers all three variants and the 404 for unknown models.

`PUT /llm/v3/completion/{apiName}/stream` returns the text deltas as `application/octet-stream` for AIP callers that expect a raw text stream rather than the Conjure chunk array.

- claude chunks: `messageStart`, `contentBlockStart` (`text`, `toolUse`, `thinking`), `contentBlockDelta` (`textDelta`, `inputJsonDelta`, `thinkingDelta`, `signatureDelta`), `contentBlockStop`, `tokenUsage`, `messageDelta`, `messageStop`. these map one to one from the anthropic messages stream.
- gpt chunks: `chunkChoices` (`choices[0].message` carries the delta, with `content` and `tool_calls[].toolCall.function`) and `completionUsage`.
- request translation for claude, read from the client's `n5` builder in the ai-fde bundle `982a3f82...js`:
  - roles are lowercased and `custom` tools become `input_schema` tools.
  - `toolChoice` maps `auto`, `any`, `toolChoiceNone` and `tool`, and keeps `disableParallelToolUse` as `disable_parallel_tool_use`.
  - `text`, `image` and `document` blocks carry `cacheControl`, which becomes `cache_control: { type: "ephemeral" }`.
  - `thinking` blocks keep `thinking` and `signature`.
  - `toolUse` becomes `tool_use` with `id`, `name` and `input`.
  - `toolResult` becomes `tool_result` with `tool_use_id` and `is_error`. the client sends `content` as one joined string and puts the result's images and documents in separate blocks after it, so a string passes through. an array of blocks is still accepted.
  - `image` and `document` blocks take `source.base64` with `mediaType` (`IMAGE_PNG` and the like, mapped to `image/png`) and `data`. media set references cannot be read from a provider, so they raise an error.
  - request `thinking` maps `enabled.budgetTokens` to `budget_tokens` and raises `max_tokens` above the budget, `adaptive` maps to `{ type: "adaptive" }`, and `outputConfig.effort` becomes `output_config.effort`.
- request translation for gpt, read from the client's `n8` builder:
  - roles are lowercased.
  - a message is either `content` (a string) or `contents` (typed `text` and `image` parts, sent as `image_url` parts).
  - an assistant message with `toolCalls` becomes `tool_calls` with `function.name` and `function.arguments`. the client sends one message per call, so consecutive calls merge into one assistant message, which openai requires before the tool messages.
  - a `TOOL` message becomes `{ role: "tool", tool_call_id, content }`, and several results for one call id join with a newline.
  - `tool_choice.specific` becomes `{ type: "function", function: { name } }`, `required` becomes `"required"`.

the translation is covered by `server/test/llm-completion.test.ts`, which runs against `server/test/llm-fake-provider.ts`. the tests include a multi-turn tool history (thinking, tool use, string tool result, image, document) for claude and parallel tool calls with results for gpt. no real provider is called in tests, so a multi-turn tool conversation with a live model is still unverified.

## model management and registered completions

`ModelManagementService` persists enrollment settings, feature enablement, model-family enablement, and usage attribution configs in the postgres `kv` store under namespace `model-management`, and loads provider state from `llm_providers` on each model-management and completion request so changes made by admin/provider writes are immediately visible.

- `PUT /llm/v3/registered/completion/{registeredModelRid}` and `PUT /llm/v3/registered/completion/{registeredModelRid}/streamCompletionChunk` resolve the registered model RID via `findModelByRid` and reuse the same completion and streaming pipeline as `PUT /llm/v3/completion/{modelApiName}`. The offline provider test verifies input-dependent output for both operations, a usage chunk at the end of the stream, and a 404 for an unknown RID.
- `PUT /model-management/models/v2`, `/models/v2/by-rids`, `/models/v2/metadata`, `/models/v2/metadata/by-rids`, and `/models/v2/availability/by-rids` query the live provider catalog, supporting paging, RID filtering, and origin filtering.
- `GET/PUT /model-management/enrollment/{rid}/config`, `PUT /self-service-config`, `GET /tier`, `GET/PUT /usage-attribution-config`, `GET /model-availability`, `PUT /feature-enablement/{rid}`, `GET/PUT /model-family-enablement/{rid}[/{family}]`, `POST /model-families/enabled`, `GET /default-usage-attribution`, and `GET /user-usage-attribution` read and write persisted configuration.
- `GET /enrollment/{rid}/rate-limits`, `POST /enrollment/{rid}/rate-limits/v2`, `POST /rate-limits`, `POST /rate-limits/v2`, `POST /rate-limits/default-per-user`, and `POST /rate-limit/{rid}` compute rate limits from the runtime `llm` bucket configuration and enrollment enablement.

covered by `server/test/llm-operations.test.ts`, `server/test/model-management-operations.test.ts`, and `server/test/llm-builtin-completion.test.ts`. The model-management test calls router dispatch with complete `/language-model-service/api` paths; the six V2 operations verify distinct catalog pages, registered provider and metadata lookups, missing RID filtering, and rate-limit changes after persisted enrollment enablement is toggled. All six record PostgreSQL state on successful router calls.

## `/language-model-service/ws`

the shell advertises `languageModelServiceWebsocket` in its endpoints map. the client never opens that socket. every one of its 11 uses in the bundles is the aip-assist sidebar feature gate `null != endpoint("languageModelServiceWebsocket") && null != endpoint("languageModelServiceApi")`. no bundle holds the path, a `new WebSocket` call for it or a frame shape, so `server/index.ts` now upgrades `/language-model-service/ws` with the shared inert websocket shim that answers pings without inventing a model-stream protocol.

## limitations

The V2 model metadata and rate-limit response shapes are inferred; they are not verified against a captured response. Only configured providers are returned as registered V2 models. Built-in models without an override still return the explanatory canned completion, not a generated answer. Usage attribution and enrollment settings are persisted but do not implement quota accounting or authorization policy.


## enrollment visibility contract

GET `/model-management/enrollment/{rid}/config` returns `{ enrollmentConfig }`. the nested object includes `aipEnablementStatus: "ENABLED"` and the requested enrollment rid. the control panel reads this wrapper in `16343ac0...js:1:1998` and in the `Md` helper in `3e6c8d4e...js`. returning the config without the wrapper made the AIP setting card visibility check throw.

## well-known api names

`languageModelsV2()` also lists each configured provider model under the pltcorp api name its id maps to, for example `AnthropicClaude_4_6_Sonnet` for `claude-sonnet-4-6`, and `findModel` resolves those names. Pilot only accepts models from fixed lists of these names. see [pilot-app.md](../apps/pilot-app.md).
## echo and environment providers

`server/lib/llm-echo.ts` is the offline provider. `openAiStream` in `server/lib/llm-completion.ts` routes providers of type `echo` to it, and it builds OpenAI stream events that go through the same `openAiChunks` parser as a real server, so streaming, tool calls and usage recording behave the same. migration `102_llm_echo_provider.sql` allows the `echo` type in `llm_providers`. `envProviders` in `server/lib/llm-providers.ts` reads `FOSSANTIR_LLM_BASE_URL`, `FOSSANTIR_LLM_API_KEY`, `FOSSANTIR_LLM_MODELS` and `FOSSANTIR_LLM_ECHO`. see [ai-models.md](../self-hosting/ai-models.md).

a 2026-11-26 browser check on port 6404 with `FOSSANTIR_LLM_ECHO=1` opened a Logic file with one string input and a Use LLM block bound to the echo model, ran Preview run with `printer on fire`, and the debugger and function output showed `echo: printer on fire`. the Runs panel listed the run.

## enablement

`GET /config/v1/enabled`, `POST /config/v1/enabled` (getIsEnabledForAttribution) and `GET /config/v1/enrollment/{enrollmentRid}/enabled` answer a boolean from live state: at least one model in the provider catalog, and the enrollment's persisted `enabled` setting (written by `PUT /model-management/enrollment/{rid}/config`) not false. a project attribution (`{type:"project", project:{projectRid}}`) resolves the enrollment from the project resource's organization and is false when the project does not exist. `server/test/llm-configuration.test.ts` covers it.

The registered completion routes resolve configured models by RID. The router contract test checks prompt-dependent results for both the direct response and the binary chunk stream.
V2 model and metadata lists validate positive integer page sizes and non-negative integer string page tokens, rejecting malformed pagination with `400` rather than silently returning misleading pages. Exhausted pages return an empty list and null token.

The v2 contract test adds a registered local provider, confirms RID and metadata lookups find it, then removes that provider and checks both list and by-RID lookups no longer contain it. Enrollment-specific and attribution-wide v2 rate limits (including project attributions resolved through the project's organization enrollment) are checked before and after toggling the persisted enrollment config. `scripts/operations/extract.ts` binds `ModelManagementService` directly to `languageModelServiceApi` so the six previously unresolved v2 routes score under that endpoint.

`PUT /model-management/enrollment/{rid}/config` takes the control panel's `{ patches: [{ type, [type]: value }] }` and changes only the named settings. The AIP settings dialog reads `modelFamilyEnablementStatus` from the config, a map from model family to `ENABLED`, `DISABLED` or `DISALLOWED`, which is empty until it is set.

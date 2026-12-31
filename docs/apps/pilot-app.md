# pilot-app

`/workspace/pilot-app` renders the Pilot prompt screen once an LLM provider is configured. a headless chromium check on 2026-11-26, against a database with one anthropic provider listing `claude-sonnet-4-6` and `claude-haiku-4-5`, showed "What do you want to create?", the model, type, theme and save location pickers and the recents list, with no console error and no `[stub]` call.

## model selection

the client runs `GetAllUsableLanguageModelsQuery`, which reads `languageModels(filter: {status: USABLE})` and keeps only `apiName`. it then looks for the first name from two fixed lists in its bundle (`ebc18159...js`): a small model list (`AnthropicClaude_4_5_Haiku`, `AnthropicClaude_3_5_Haiku`, `GPT_5_mini`) and a large model list (`GPT_5_6_SOL`, `AnthropicClaude_4_6_Opus`, `AnthropicClaude_4_6_Sonnet`, `AnthropicClaude_4_5_Opus` and so on). when no large model matches, it shows the "No models available" notice.

fossantir names provider models with a hash (`<provider>-<sha1 prefix>`), so none of them matched. `wellKnownApiName` in `server/lib/llm-providers.ts` now maps a provider model id to the pltcorp api name, for example `claude-sonnet-4-6` to `AnthropicClaude_4_6_Sonnet`, `claude-3-5-haiku-20241022` to `AnthropicClaude_3_5_Haiku`, `gpt-5.5` to `GPT_5_5` and current dashed GPT ids such as `gpt-5-6-sol` to `GPT_5_6_SOL`. `aliasCatalog()` returns one extra catalog entry per mapped model, `languageModelsV2()` lists them next to the hashed entries, and `findModel` resolves either name, so a completion sent to the alias reaches the real provider. a name that a hashed entry already uses is never aliased. `server/test/llm-model-aliases.test.ts` covers the mapping.

## model picker

the prompt screen also runs `AvailableModelsQuery` (hash `8c1954f1...`), two `languageModelsV4` aliases. `palantirProvidedModels` is matched by `originInfo.apiName` against the client's own provider table, and `registeredModels` is passed through a filter that calls `originInfo.rid.startsWith(...)`. our `RegisteredLanguageModelInfo` had no `rid`, so as soon as a provider was configured Pilot crashed with `TypeError: Cannot read properties of null (reading 'startsWith')`. `v4Of` in `server/services/language-model-service.ts` now sets `originInfo.rid` to the model rid. the client then drops our registered models, because it only keeps rids under `ri.language-model-service..registered-model.` that have a vision modality. the gateway answers `languageModelsV4` inside `AvailableModelsQuery` with only the provided models a configured provider backs, through `languageModelsV4(true)`, so the picker lists `Claude Sonnet 4.6` and `Claude Haiku 4.5` for the echo setup below instead of every built-in name. other v4 queries, such as the Model Catalog, still list all 94.

## sweeping it

Pilot needs an inference provider; a fresh server does not invent one. to use an OpenAI-compatible server whose actual model id is not in Pilot’s allowlist, set `FOSSANTIR_LLM_BASE_URL`, `FOSSANTIR_LLM_MODELS` and `FOSSANTIR_LLM_ALIASES`. for example:

```sh
FOSSANTIR_LLM_BASE_URL=http://127.0.0.1:8000/v1
FOSSANTIR_LLM_MODELS=HuggingFaceTB/SmolLM2-135M-Instruct
FOSSANTIR_LLM_ALIASES=GPT_5_6_SOL=HuggingFaceTB/SmolLM2-135M-Instruct
```

aliases are comma-separated `apiName=modelId` pairs and only resolve to ids in that provider's model list. `GetAllUsableLanguageModelsQuery` sees the allowed API name; `AvailableModelsQuery` sees the real model name in `displayName`. completion requests send the real model id to the provider. the port 7410 sweep rendered the prompt and picker with local SmolLM2, and a separate request through `GPT_5_6_SOL` returned generated text. this verifies the landing and completion routing, not the full application generation flow. without an inference provider Pilot still reports that no models are available.

for an offline UI-only check, start the sweep server with `FOSSANTIR_LLM_ECHO=1 FOSSANTIR_LLM_ECHO_MODELS=claude-sonnet-4-6,claude-haiku-4-5`: the offline echo provider then serves those ids, `aliasCatalog()` lists them as `AnthropicClaude_4_6_Sonnet` and `AnthropicClaude_4_5_Haiku`, and completions sent to those names come back from the echo model. a provider saved through `POST /fossantir/api/ai-models` with the same model ids works the same and survives restart. `server/test/pilot-app-models.test.ts` covers the catalog query, live persisted model-list changes, the v4 origin rid, the env model list and completion routing for both Anthropic and GPT aliases.

## gaps

- the picker only offers names in the client's own provider table. a provider model with no pltcorp api name, such as `llama-3`, stays invisible to Pilot.

- the create flow after the prompt (name completion, repository bootstrap, container creation) was not re-checked in this pass.
- the container preview route loads lazy chunk 15861 (`7ebda7f4...js`), which is not in the shards, so it cannot render.

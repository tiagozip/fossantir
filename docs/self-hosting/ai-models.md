# ai models

fossantir does not ship any language model. an admin adds a provider with its own key, enables the model ids they want, and those models show up in AIP Analyst, AIP Assist and the other AIP apps.

open AI models in the sidebar, or go to `/workspace/fossantir-ai-models`. only admins can open the page or call its api.

the switch at the top turns AIP features on or off for every user. it is on by default. the client reads it as `me.isAipEnabled`, and logic resources report it too. the api is `GET /fossantir/api/ai-models/settings`, which returns `{"enabled": true}`, and `PUT` with the same body changes it. the value is stored in the `kv` table under `aip-settings`.

## model training runner

the same page has a "Model training runner" select with Local, Modal and Beam. it stores which runner Model Studio training should use, and defaults to Local. the api is `GET /fossantir/api/ai-models/training-runner`, which returns `{"runner": "local", "runners": [{"id", "name", "description"}]}`, and `PUT` with `{"runner": "modal"}` saves a choice. an unknown id answers 400. the value is stored in the `kv` table under `training-runner`, and `trainingRunner()` in `server/lib/training-runner.ts` is what a training backend should read. nothing trains yet, see `docs/todo.md`.

the page is also the third entry in the control panel sidebar's fossantir group, see `docs/apps/blueprint-apps.md`.

## add a provider

each provider has a name, a type, a base url, an optional api key and a list of enabled model ids.

- type `OpenAI compatible` speaks `POST {base}/chat/completions` and `GET {base}/models`. use it for OpenAI, OpenRouter, vLLM, Ollama, LiteLLM and anything else with that surface.
- type `Anthropic` speaks `POST {base}/v1/messages` and `GET {base}/v1/models`. use the base url without `/v1`, which is `https://api.anthropic.com` by default.

base url examples:

- OpenAI: `https://api.openai.com/v1`
- OpenRouter: `https://openrouter.ai/api/v1`
- Ollama on the same machine: `http://localhost:11434/v1`
- vLLM: `http://your-host:8000/v1`

the base url must be http or https, and it must not contain a password. put keys in the api key field.

## keys

the key is written to the `llm_providers` table in postgres. the page shows only the last characters as a hint, and the api never returns the full key. a key is never written to the logs. leave the key field empty when editing to keep the stored key.

if you would rather keep the secret out of the database, type `env:NAME` in the key field. the server reads `NAME` from its environment on each request. the name must start with a letter or underscore, and it can contain letters, digits and underscores. for example, `env:OPENROUTER_API_KEY` reads `OPENROUTER_API_KEY`.

servers without auth, such as a local Ollama, leave the key field empty.

## providers from the environment

the server can also add providers at boot without the AI models screen. they live in memory only, and a stored provider with the same id wins.

- `FOSSANTIR_LLM_BASE_URL` adds an OpenAI compatible provider with the id `env`. `FOSSANTIR_LLM_API_KEY` is its key, read from the environment on every call, and `FOSSANTIR_LLM_MODELS` is a comma separated model list that defaults to `gpt-4o-mini`.
- `FOSSANTIR_LLM_ECHO=1` adds the offline `echo` provider. it never makes a network call. its model list is `FOSSANTIR_LLM_ECHO_MODELS`, comma separated, and defaults to one model named `echo`. naming a real model id such as `claude-sonnet-4-6` gives it the pltcorp api name apps like Pilot look for, so `FOSSANTIR_LLM_ECHO=1 FOSSANTIR_LLM_ECHO_MODELS=claude-sonnet-4-6,claude-haiku-4-5` renders `/workspace/pilot-app` offline. the provider type `echo` can also be chosen in the AI models screen.

the echo model answers `echo: <last user message>`. when the request offers tools and the message contains `/tool <name> {json}`, it calls that tool with the json as arguments instead. a forced `tool_choice` calls the forced tool with the first json object in the message. after a tool result it answers `tool result: <result text>`. token usage counts words. tests and offline demos use it so Logic and agent runs need no key. `server/test/llm-echo-provider.test.ts` covers it.

## enable models

open the models dialog for a provider and press "Fetch models" to list the ids the server reports. servers that have no `/models` route still accept ids typed into the field. tick the models to enable and save. only ticked ids appear in the apps.

each enabled model gets a stable rid and apiName, described in [services/language-model-service.md](../services/language-model-service.md).

## check that it works

open AI models in the sidebar, or go to `/workspace/fossantir-ai-models`. with no provider configured, the page shows `No AI providers` and says `Add an OpenAI compatible server or Anthropic to make models available.` a headless Playwright check on port 6417 verified that empty state with no page errors, no console errors and no `[stub]` lines.

then add a provider, fetch models and enable one. open AIP Analyst and pick the model in the composer. with a working key, the composer streams an answer. when a request fails, the server logs the upstream status and the first few hundred characters of the upstream response, without the key.

## limits

- aip-assist answers with the first enabled model. choosing a model per question is not wired yet.
- tool calls work for the title flow and for the tool shapes the composer builds. a multi-turn tool conversation is covered by `server/test/llm-live-provider.test.ts`, which can run either against the built-in fake provider (default) or a real OpenAI compatible endpoint when `FOSSANTIR_TEST_LLM_URL`, `FOSSANTIR_TEST_LLM_MODEL` and optionally `FOSSANTIR_TEST_LLM_KEY` are set.
- provider calls are rate-limited per user (`FOSSANTIR_RATE_LIMIT_LLM_RPM`, default 60 requests per minute) and token usage (`inputTokens`, `outputTokens`, request and error counts per user, model, and provider) is persisted in the `kv` table under `llm-usage` and exposed at `GET /fossantir/api/ai-models/usage` and `/language-model-service/api/model-management/usage`.

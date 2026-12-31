# Workshop LLM service

`WorkshopLlmService` is built on `carbonApi`, so the four POST operations live under `/carbon-server/api/llm/v1/`: `generateVariables`, `generateWidgets`, `updateWidgets` (`updateWidget` in the client) and `select`. `server/services/workshop-llm.ts` implements them. The shipped client only forwards an opaque body and no captured response exists, so the request and response shapes are inferred.

Each call reads the enabled providers from postgres (`llm_providers` plus env providers). If a non-echo provider is configured, the prompt goes through `answerText` and the JSON reply is used. With no real provider, deterministic local heuristics compute the answer from the input:

- `generateVariables` takes `{prompt, existingVariables?}` and returns `{variables: [{id, name, type, description}]}`. Names come from quoted phrases or the list after "variables/fields for", become camelCase ids, get a type inferred from keywords (timestamp, numeric, boolean, array, string), and skip ids already in `existingVariables`.
- `generateWidgets` takes `{prompt, variables?}` and returns `{widgets: [{id, type, title, variableIds}]}` with widget kinds (table, chart, filter, button, metric, text) chosen from the prompt and linked to variables whose ids match the subject.
- `updateWidgets` takes `{prompt, widget}` and returns `{widget, widgets}` with the widget renamed or retyped as the prompt asks.
- `select` takes `{prompt, options}` (strings or objects with `id` and `description`) and returns `{selected, selectedOption, scores}`, ranking options by keyword overlap.

Missing prompt, widget or options return a 400 `INVALID_ARGUMENT`. `server/test/workshop-llm.test.ts` covers each operation through the router.

# AiService

`server/services/ai-service.ts` serves `/ai-fde/api/ai/v1`. The corpus exposes the three legacy Conjure calls but does not resolve the endpoint or supply captured response bodies. The chat request envelope and `choices[0].message.content` response are visible in the client (`7335ec2d...js`); the remaining shapes are local compatibility choices.

- `PUT /chat/v2` translates `{request: {languageModelRid, messages, params}}` to the existing configured model runner and returns `choices`. It preserves message roles and system text. Nonempty `functions` are rejected rather than silently ignored.
- `PUT /completion` runs `{request: {languageModelRid, prompt, params}}` using the same runner and returns the generic completion union.
- `POST /object-suggestions` filters the shared ontology object-type registry by `query` (also `searchTerm`, `prefix` or `text`), with an optional `limit`. The locally inferred response is `{suggestions, total}` and describes object types rather than individual object instances.

The two model operations need a configured provider; unknown model IDs return 404. `server/test/ai-service.test.ts` uses a fake local provider, checks distinct outputs and error cases, and searches registered object types. The tracer records network/database work for model requests and computed results for suggestions.

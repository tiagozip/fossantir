# ontology llm plugin

`POST /llm/usePlugin` supports the client's `stringPlugin` union with `userPrompt` and `config.languageModelApiName`. It executes the selected configured language model via the existing completion engine and returns `{type: "stringPlugin", stringPlugin: {response}}`. Unknown models return 404 rather than a canned answer. Both `/ai-fde/api` and `/ontology-metadata/api` are supported.

`server/test/ontology-llm-operations.test.ts` exercises the offline echo provider with distinct prompts. Trace output shows real provider usage and PostgreSQL work. The current completion helper does not forward the plugin's temperature or token limit.

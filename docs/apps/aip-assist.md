# aip-assist

prefix `/aip-assist/api`, handled in `server/services/aip-assist.ts`. chats are stored in the shared kv table under the `aip-assist` namespace.

| method | path | response |
| --- | --- | --- |
| GET | `/chat/checkAvailability` | model catalog availability (the configured test model returns the captured `{"available":true}`) |
| GET | `/chat/checkPublicDocsIndicesAvailable` | whether a public documentation source has indexed documents |
| POST | `/chat/create` | `{"chat":{"rid","exchanges":[],"createdAt"}}` |
| GET | `/chat/{chatRid}` | `{"chat":...}` |
| POST | `/chat/{chatRid}` | plain text stream, see below |
| GET | `/chat/{chatRid}/exchange/{exchangeRid}/poll` | `{"exchange":{"rid","finished","messages"}}` |
| POST | `/chat/{chatRid}/exchange/{exchangeRid}/cancel` | marks a pending persisted exchange cancelled |
| GET | `/chat/{chatRid}/related-questions` | suggestions derived from persisted user questions |
| POST | `/chat/{chatRid}/eval` | a model-generated suggestion persisted with the request |
| POST | `/documentation/check-custom-docs-availability` | `{"available":false}` |

## send message stream

the client reads the body with regexes, so the response is text in this order:

```
---- CHAT EXCHANGE RID: <rid> ----
---- FINAL ANSWER CHAT MESSAGE ID: <id> ----
---- FINAL ANSWER BEGINS ----
<answer markdown>
```

the exchange is stored as already finished, so the client's first poll returns it. messages are conjure unions: `{type:"userMessage",userMessage:{type:"markdownQuestion",markdownQuestion:{userMessage}}}` and `{type:"agentMessage",agentMessage:{type:"markdown",markdown:{agentMessage}}}`.

when at least one provider has an enabled model, `POST /chat/{chatRid}` sends the question through the first catalog model with `answerText()` and returns that model's text in the plain-text stream. when no provider is enabled it returns `No models are enabled. Add a provider in AI models to answer questions.` so the empty-state behavior stays explicit. the `Chat` field names other than `rid` are inferred, the client only reads `rid` off the create response in the code i found. handler tests cover model and indexed-document availability, chat create/send/get/poll, input-dependent related questions, cancellation during a delayed completion, and persisted model-generated evaluations. A fake anthropic provider proves requests go to the first enabled model.

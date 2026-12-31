# ChatService

`server/services/aip-assist.ts` handles the bundle's `/aip-assist/api/chat` contract using the existing PostgreSQL kv chat store and model catalog. GET loads existing exchanges and returns NOT_FOUND for an unknown chat. Cancellation persists a pending exchange as finished/cancelled and prevents its eventual model response from being appended; cancelling a completed exchange is a no-op. It does not terminate the provider's HTTP request.

Related questions are deterministic follow-ups derived from distinct non-cancelled user questions, not a canned empty list. Evaluation sends the transcript and evaluation request through the existing model completion engine and saves the suggestion in kv. The `{suggestion}` evaluation envelope is inferred: the bundles contain the generated method but no consumer or captured evaluation response.

Availability reloads configured providers from PostgreSQL. Public documentation availability uses existing documentation and document tables and requires a source marked `public: true` with an indexed document. That marker is a local semantic because the only supplied capture is chat availability. No separate indexing store is introduced.

`server/test/aip-assist.test.ts` verifies all six assigned operations, including a delayed provider response cancelled before completion, model-generated persisted evaluation and availability changing after public document indexing.

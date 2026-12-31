# llm-embeddings-index

files: `server/lib/embeddings.ts`, route in `server/services/language-model-service.ts`, tests in `server/test/llm-embeddings-index.test.ts`.

## embed

`embed(texts, model?)` returns `{ vectors, inputTokens }`, one `Float32Array` per input text, unit length.

- when an openai-compatible provider in `server/lib/llm-providers.ts` lists a model that supports embeddings, the call posts to `<baseUrl>/embeddings` with `{ model, input }`. with no `model` argument, the first model whose id contains `embed` wins. with a `model` argument, the provider must list that exact id. the vectors come back in input order, and `inputTokens` is the upstream `usage.prompt_tokens`.
- otherwise the text goes to the local hashing embedder: `local-hashing-384`, 384 dimensions. it lowercases the text, splits it into letter and digit runs, drops a small stopword list, and hashes each word at weight 1 and each padded character trigram of the word at weight 0.5 into a signed bucket with fnv-1a. the result is normalised. `inputTokens` counts the raw tokens.

the local embedder is lexical. it matches shared words and word stems, not meaning, so a paraphrase with no shared vocabulary will miss. configure a provider with an embedding model when semantic recall matters.

## VectorIndex

`VectorIndex.open(namespace, key)` loads a map through `persistentMap` from `server/lib/persistent-state.ts`. each entry stores its vector as base64 `Float32Array` bytes next to its metadata, and the index keeps decoded `Float32Array` copies in memory for search.

- `upsert(id, vector, metadata?)` normalises the vector and saves. a vector with a different dimension than the index holds throws.
- `delete(id)` returns whether the id existed, and saves only when it did.
- `topK(query, k = 5, filter = {})` returns `{ id, score, metadata }` sorted by cosine score. `filter` is an equality match on every key in it.
- `size` and `dimensions` report the entry count and the vector length.

## route

`POST /language-model-service/api/embeddings/v1` with body `{ texts: string[], model?: string }`. up to 256 texts per request. the response is `{ model, dimensions, embeddings: number[][], usage: { inputTokens } }`.

- an empty list, a missing list or a non-string entry returns 400.
- each call consumes one token from the `llm` rate limit bucket for the calling user, and returns 429 with `retry-after` when the bucket is empty.
- each call records one event in `server/lib/llm-usage.ts` under the provider id and the model. the hashing embedder records under the provider id `local`. errors from a remote provider record `status: "error"` and return 502.

the client bundles do not call this route, so the request and response shape is ours, not Foundry's.

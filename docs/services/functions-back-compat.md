# functions back compatibility

`server/services/functions-back-compat.ts` serves the two POST operations under `/function-registry/api/back-compat` and `/ai-fde/api/back-compat`.

- `/batch/check` compares `entries` (also accepts `requests`), each with `functionRid`, optional `version`, and `candidateSpec`. Explicit `previousSpec` and `candidateSpec` pairs are supported too. Results include a compatibility boolean and discriminated failure reasons.
- `/package/check-by-parent` reads published functions belonging to `parentCompassRid`, selects `functionsVersion` when present, and compares `candidateFunctions` by function RID or external identifier. An omitted published function is reported as dropped.

The bundle `2480bd7c…` calls the package route through `functionRegistryApi` with `parentCompassRid`, `functionsVersion`, and `candidateFunctions`. It renders `droppedFunction`, `incompatibleFunctionChange`, `droppedInput`, `addedRequiredInput`, and incompatible input/output type reasons. No response capture is available; batch envelopes and candidate spec wrappers are local inferred conventions. Both methods operate on the existing registry rather than a separate function store.

`server/test/functions-back-compat.test.ts` publishes a function, detects removal and a newly required input, accepts an unchanged signature, and checks mixed batch results. Tracing records registry memory access and input-dependent computation. Remaining depth: security scope changes, nested type assignability, and parameter reordering are not checked yet.

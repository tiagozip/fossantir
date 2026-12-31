# instantiated transforms

All routes are relative to `/eddie/api/instantiated-transforms`.

- `POST check` and `check-v2` reuse the existing buildability validator: dependency cycles, missing columns, transform arguments and schema propagation are computed from the supplied pipeline.
- `POST check-buildable-v2`, `check-buildable-v3`, `check-testable` and `check-testable-compacted` already used the real validator. Dedicated traced tests now exercise success and validation errors on each route.
- `POST expression-output-type` compiles the expression through `pbx-expressions`. The client supplies `expression`, `inputSchema`, arguments and scope. Supported literal, column and column-expression nodes return `{type:"success",success:{outputType:{types:[{physicalType}]}}}`; unsupported expressions return tagged validation errors. Argument references, grouped expressions and nested physical types are not yet resolved.
- `POST expression-output-type-batch` applies that compiler to each entry in `requests` and returns `results`. The bridge operation exists in the bundles but no invocation or captured body was found; this batch envelope is inferred.
- `POST columns-matching-metadata-expression` takes `{schema,arguments,metadataExpression}` and returns `{type:"success",success:{columns}}`, matching the bundle call site. It reuses the pipeline translator's column-name predicate evaluator, including boolean composition, equality, regex, prefix and suffix predicates. Type predicates and argument references remain unsupported.

- `POST expand-transform` resolves a supplied transform definition, a supplied definitions array or a registered logic transform, then recursively substitutes the instance's argument and parameter references into nested transforms and outputs. Unknown definitions yield a tagged error; the successful envelope is `{type:"success",success:{transforms,outputs}}`.

The r17 tracer pass reconfirmed successful compute evidence for all six assigned operations. Additional assertions cover boolean composition and negation of metadata predicates, plus mixed valid/invalid expression batches: an unknown column reports its own error without suppressing a sibling's inferred type.

The r16 tracer pass reconfirmed compute evidence for all six assigned operations. Expansion regression coverage additionally selects the matching ID from multiple definitions and substitutes parameter references nested inside arrays.

No matching API captures exist. The expansion envelope is inferred from the bundled bridge method and tested with distinct argument values; group bindings beyond the supported argument nodes are not yet inferred.

Tests: `server/test/eddie-instantiated-ops.test.ts`. Regression coverage also checks an unmatched metadata predicate returns no columns and an unknown column produces a typed expression error rather than a fabricated output type. Tracer confirms computed output for all nine covered operations using contrasting requests. The operation extractor resolves `InstantiatedTransformsService` to `eddieApi`, the endpoint used by the bundled pipeline builder.

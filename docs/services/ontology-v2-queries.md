# ontology-v2-queries

`server/services/ontology-v2-queries.ts` serves `/api/v2/ontologies`, the query execution endpoint that the generated OSDK calls for ontology queries.

Endpoint covered:

- `POST /api/v2/ontologies/{ontology}/queries/{queryApiName}/execute`, with an optional `version` query parameter and a body of `{ "parameters": { ... } }`. The response is `{ "value": ... }`.

The query is resolved among the published functions by `apiName`, by the camel-cased display name when the function has no `apiName` (the same name `queryTypes` reports), or by function rid. It is looked up in `server/services/function-registry.ts`. Without a `version` parameter the first registered version is used, which is the newest one because the registry keeps specs newest first. The ontology segment is not checked, so every ontology name resolves to the same query set.

Execution goes through the default export of `server/services/function-executor.ts`, which is the only export that module has. The service posts to its `/versions/{version}/execute` route with plain JavaScript values. The executor's external stubs answer `sum` with a number and any other external name with the parameter record back, so the only return shapes tested are those two. Logic functions go through the executor's transform engine with the same plain inputs, and that path has only been exercised for the missing-logic case.

Value encoding, both directions:

- Primitives: `string`, `boolean`, and `integer`, `long`, `float`, `double` as numbers. Integer types reject fractional numbers. A declared type that does not match the value returns `InvalidParameterValue`.
- Lists are arrays. Sets are arrays with duplicates removed on input.
- Dates arrive as `YYYY-MM-DD` and must be a real calendar day. Timestamps arrive as any ISO 8601 string and leave as `toISOString()` output. Inside the service they are tagged as `{ kind, value }` so the function can tell them apart from strings, and they encode back to the same strings.
- Object references are `{ "__apiName": "...", "__primaryKey": ... }`. Anything else that has those two keys is also treated as a reference.
- Object sets are arrays of object references.
- Structs are plain objects. When the input declares `struct.fields`, each field decodes with its own type. Undeclared fields pass through untyped.

Shapes are inferred from the bundle contract at `bundles/frontend/` (`rg -l 'queries/{{rawFuncApiName}}/execute' bundles/frontend`) and from the error catalogue in the same api-docs. The `dataType` layout for each input is the function registry's own shape (`{ "type": "list", "list": { "elementsType": ... } }` and so on). Struct fields and set element types follow the same pattern, which is our choice and not something the bundles spell out.

Errors use the Foundry envelope with `errorCode`, `errorName`, `errorInstanceId` and `parameters`:

- `Ontologies:QueryNotFound` (404) when the query name or the version is unknown.
- `Ontologies:InvalidParameterValue` (400) for a missing required parameter, an unknown parameter name, a value that does not decode, or an input the executor rejects.
- `Ontologies:QueryEncounteredUserFacingError` (409) when the executor reports a runtime failure, with the executor's message.

Known gaps: the executor stub cannot return a bare object or a bare date, so those return shapes are only covered inside a returned record. A parameter named `type` that holds a value with a `type` field may be mistaken for an executor conjure value. Object set semantics beyond the array shape are not modelled.

Tests live in `server/test/ontology-v2-queries.test.ts` and register their own query functions through the registry service.

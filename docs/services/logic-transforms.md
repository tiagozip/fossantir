# logic transforms

All routes are served under `/eddie/api/logic/transformations`; the `/ai-fde/api` alias forwards to the same handlers.

- `GET all` and `POST all/v2` refresh language model providers from `llm_providers` before returning `{allExpressionDefinitions,allLlmToolSpecDefinitions,allLogicalTypeDefinitions,allModelDefinitions,allTransformDefinitions}`. The `GET` route accepts the optional `language` query parameter; `POST all/v2` accepts the bundle's `language`, `logicFunction`, `branchRid` and `attribution` payload.
- `GET builtInModelInformation` and `POST builtInModelInformation/v2` refresh providers from Postgres and return `{models}`, matching the `getBuiltInModelInformationV2({attribution}).models` client call sites.
- `POST external-transforms` takes `{externalTransformIdentifiers,logicRid,branchRid,ontologyWriteMode}` and returns `{loadedExternalTransforms:[{identifier,result}]}`. Each identifier may pass `transformId`, `function.functionRid` or `action.actionTypeRid`. Known logic transforms and functions published in `function-registry` return `{type:"transformResult",transformResult:{transform}}`; missing entries return `{type:"errorDetails",errorDetails:{errors}}`. Action type parameters and function input/output parameter types are not yet synthesized into the returned transform definition.

No API captures exist for these paths. Covered by `server/test/eddie-logic-transforms-ops.test.ts` and verified with the operation tracer (`pg` state on the catalog routes and `compute` on external transform resolution).

The catalog contract test uses the bundle’s `eddieApi` base. It verifies provider removal changes model information and that an empty external identifier selection yields no transforms. The tracer records Postgres for catalog reads and compute for external transform resolution.

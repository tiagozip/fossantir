# codex-hub

`codexHubApi` maps to `/codex-hub/api` in `docs/reference/endpoints.json`. the local client declares `TemplateService`, `HubComputationService`, `DslService`, and `UnitsService` under this base path. no captured response bodies exist for this service.

## covered endpoints

- `POST /templates` creates a template and returns its rid as a JSON string.
- `POST /templates/createAndRegister` stores `codexTemplate` at version `0.0.0` and returns `{templateRid, templateVersion}`.
- `POST /templates/{templateRid}/versions/{templateVersion}` registers a version and returns 204. duplicate versions return a Conjure conflict.
- `POST /templates/definition/v2` returns `{versionedCodexTemplate: {templateRid, templateVersion, codexTemplate}, objectTypeRid}`. omitting `templateVersion` selects the last registered version.
- `POST /templates/definition` returns the stored template definition directly. this legacy response shape is inferred.
- `DELETE /templates/delete/{templateRid}` deletes the template and all its versions, then returns 204.
- `GET /v1/units/unit` and `GET /v1/units/quantity` list names from the built-in registry in `server/lib/codex-units.ts`. `/{name}` lookups return `{name, alternateNames}` and 204 when unknown.
- `GET /v1/units/conversion/{unit}` and `/conversionV2/{unit}` return the units convertible from `unit`. `POST /v1/units/batch/conversion` and `/batch/conversionV2` return an object keyed by unit name. the batch shape is guessed: the client only has route definitions and delegating wrappers for it.
- `POST /v1/computation/batch-limit` and `GET /v1/computation` use persisted limits; see [hub computation](../services/hub-computation.md).
- `POST /v1/dsl/check|compile|evaluate` and `/v1/dsl/batch/check|compile|evaluate` run the engine in `server/lib/codex-dsl.ts` (tokenizer, parser, type checker, interpreter, no `eval`). the requests accept `unparsedProgram`, `unparsedProgramV2`, or the bare `{program, typedInputs, returnType}` object that the Quiver formula card sends to check. results map `NaN` and `Infinity` to strings as the client expects. batch responses are arrays aligned with the request.
- `POST /v1/computation/blob` evaluates summarizer nodes (`statistics`, `time-extent`, `periodic-histogram`) in `server/lib/codex-compute.ts`. the child can be a `point-set`, `unit-conversion`, `dsl-formula`, or a `timeseries`/`time-series` node that points at a derived series in the time-series-catalog store (depth cap 32, cycles return `HubComputationService:CycleDetected`). other node kinds return 400 `HubComputationService:UnsupportedComputation`.
- `POST /v1/computation/blob` and `/v1/computation/batch/blob` also run the quiver runner nodes (`read-series`, `rolling`, `resample`, `arithmetic`, `threshold`, `derivative`, see [ts-quiver-runner](../services/ts-quiver-runner.md)) under a summarizer. the range is the summarizer `startTimestamp` and `endTimestamp`, and the points come from the ts point store. the batch body is a list of nodes and the response is a list of blobs in the same order, a shape the client bundle does not show. one failing node fails the whole batch with 400.
- `deferrable-blob`, `deferrable-blob-v2`, `stream`, `formatted-stream`, `output`, `resolve/series`, `batch/nested/blob` and `batch/parameterized/blob` run the supported computation graphs; streams emit Arrow IPC. See [hub computation](../services/hub-computation.md) for shapes and limitations.
- `POST /templates/compile/unresolved` looks up the registered template and returns `{compiledTemplates: [{compiledTemplate: {type: "unresolvedNode" | "error"}}]}`; this is what `useResolvedTemplateTree` reads. template `property-type` nodes become `time-dependent-property` nodes with `{objectLocator, propertyTypeRid}`.
- `POST /templates/definition/templatize` maps `time-dependent-property` nodes back to template `property-type` nodes (or `root-object-property` when `type` is `templateToSensorObject`). a request without `unresolvedNode` returns 400 `TemplateService:InvalidTemplate`.
- `POST /templates/compile`, `/templates/compile/v2` and `/templates/definition/permissions` return 400 `TemplateService:UnsupportedOperation`: no client code calls them, so the response contract is unknown.
- `TemplateStorageService` routes (`POST /template-storage/templates`, `/templates/batch`, `GET /templates/{rid}`, `POST /templates/{rid}/versions/{ver}`, `/template-storage/delete/{rid}`) read and write the same template map as the hub routes. the same handler also serves `/opus-server/api/proxy/codex-hub`, the prefix used when a branch or scenario is active.

unknown template rids and versions return Conjure 404s. template state is persisted through the shared `codex-hub/templates` postgres-backed map; template mutations await the write before replying. creation records the shared store's `me.id` and `now()` timestamp.

## contract evidence and limits

`bundles/frontend/dfdd79d2b756a9c237a6d73764c186e1c962202b405ffa375cd6a3bc1c98b49a.js` contains the Conjure route tables. the derived-series code calls `createTemplate({objectTypeRid})`, uses the returned string as the rid, and registers `{parameterizedNode, outputType}` at version `0.0.0`. the derived-series viewer reads `versionedCodexTemplate.codexTemplate.parameterizedNode`, `.outputType`, and `.templateVersion` from the v2 definition response. batch-limit callers read `.limit`.

the unit table is a static registry with base-unit conversion `base = value * factor + offset`; it does not cover every unit Foundry ships.

## verification

`server/test/codex-hub.test.ts` covers units, conversions, configuration, DSL check/compile/evaluate and their batches, the bare-program request, each summarizer, the non-summarizer error, the templatize and compile round trip, template storage and the proxy prefix. in a headless browser the Quiver "Numeric series formula" card calls `/codex-hub/api/v1/dsl/check`, `/batch/check` and `/evaluate`: `sqrt(16) * 2` is accepted and `sqrt(16) * (2 +` shows "Formula is invalid". no browser run reached `/v1/units` or `/v1/computation/blob`; those are covered by tests only.

## remaining gaps

- `time-dependent-property` nodes evaluate to no points because object property time series are not stored.
- `interval-statistics` summarizers are not implemented.
- `getTemplatePermissions`, `batchCompileTemplate` and `batchCompileTemplateV2` have route definitions in the bundles but no caller, so only error responses exist.

# code-assist-proxy

`server/services/code-assist-proxy.ts` serves `codeAssistProxyApi` under `/code-assist-proxy/api`. workspace records use the shared PostgreSQL-backed persistent map.

## endpoints

- `POST /workspaces` takes `{ repositoryRid, contentsProvider, reuseExisting }`. with `reuseExisting: true` and a known repository, it returns the workspace already created for that repository. otherwise it creates one.
- `GET /workspaces/{workspaceRid}` returns the workspace, or 404 `Default:NotFound`. the client polls it with the `Workspace-Authorization` header set to the secret, every `expiresInSeconds / 3` seconds.
- `DELETE /workspaces` takes `{ workspaceRid }` and returns 204.
- `GET /external-transforms-preview-config/enabled` and `GET /external-transforms-preview-config/v2/enabled/{repositoryRid}` return `false`.
- `POST /workspaces/{workspaceRid}/refresh-token` returns the current in-memory secret and expiry.
- `POST` and `GET /workspaces/{workspaceRid}/endpoints/{endpointId}/messages?endpointInstanceId=...` provide an in-memory json-rpc queue. initialize, shutdown, document open/change, completion, definition, references, hover, document symbols, workspace symbols and code actions get deterministic lightweight language-server responses.
- `GET /workspaces/{workspaceRid}/resources` lists store resources.
- dataset/file preview paths under `/workspaces/{workspaceRid}` return config, dataset metadata/json views, file contents and Arrow IPC streams for dataset arrow endpoints when the store has the requested dataset.
- `/code-assist-proxy/ws/api` upgrades through the shared inert websocket shim for the bare endpoint key.
- `/code-assist-proxy/ws/api/workspaces/{workspaceRid}/endpoints/{endpointId}?endpointInstanceId=...` upgrades to a minimal language-server websocket backed by the same json-rpc responder.

the workspace shape is `{ workspaceRid, workspaceSecret, repositoryRid, expiresInSeconds: 3600, endpoints }`. the client reads `workspaceRid`, `workspaceSecret`, `expiresInSeconds` and `endpoints` from the create response. `endpoints` includes lightweight `python` and `sql` endpoint configs so language clients can start against the shim.

the `initialize` response's `capabilities` now includes an empty `experimental: {}`. the bundled `WU`/`WR` dataset- and content-provider language features in `ebf4c9e4...js` check `key in capabilities.experimental` without first checking `capabilities.experimental` is defined, unlike their sibling feature classes. an `initialize` response that omits `experimental` entirely threw `TypeError: Cannot use 'in' operator to search for 'datasets' in undefined` on every code repository contents page load. adding the empty object satisfies the `in` check (it evaluates `false` and the optional features stay unregistered) and the page error is gone.

## inferred

the field names come from the client bundle `ebf4c9e4...js`, in `CodeAssistWorkspaceManager.createNewWorkspace`, `startUpdateWorkspaceConfigPolling` and `updateWorkspaceConfig`. the create call retries up to five times with a one second delay. a 501 on create surfaces as `Failed to create CodeAssistWorkspace after multiple retries`.

## implemented language intelligence

this is still a local lightweight language server, not a Python, TypeScript or SQL runtime. it indexes repository files at workspace start and any documents opened or changed through LSP notifications. completions are identifiers from open files plus resource names; definitions/references point to simple `def`, `class`, JavaScript/TypeScript declaration and SQL create statements; symbols come from the same index; diagnostics catch tab indentation and unmatched brackets; code actions offer a tab-to-spaces quick fix when applicable. hover echoes the selected symbol. this is enough for the editor to receive non-empty language intelligence without shelling out to external runtimes.

Arrow dataset reads return `application/vnd.apache.arrow.stream` IPC. Repository settings `datasetPreviewMaxRows` and `filePreviewMaxBytes` may lower the preview limits (1000 rows and 1 MiB). Both metadata versions serialize the dataset field schemas without scanning data. The JSON and Arrow aggregate routes accept `arrowDatasetId`, Contour `aggregates` and optional `groupBy`, execute the plan, and return aggregate rows instead of the original data. `compute-lsd/{datasetId}` evaluates a Contour set description against the selected dataset and returns column-oriented `tablev2` results.

## not implemented

semantic language intelligence is not implemented: imports, type checking, control flow, SQL catalog resolution and formatter/linter integrations are out of scope until fossantir has code execution runtimes.

## verified

on port 5302, a new repository opened in the editor, reached "Workspace connected", and reloaded with no console errors. the websocket and polling paths were rechecked on port 6229 with a dedicated `fossantir_code_assist_proxy_1` database: workspace creation returned `python` and `sql` endpoints, HTTP polling returned a `fossantir-code-assist` initialize response, and a `ws` client upgraded through `/code-assist-proxy/ws/api` and received the same initialize response. `server/test/code-assist-proxy.test.ts` covers create, reuse, read, delete, refresh, endpoint messages, language intelligence responses, Arrow IPC dataset preview handlers, websocket message handling and the subscription dispatcher. a headless chromium check on port 6231 logged in, loaded `/workspace/code`, created a workspace, exercised HTTP completions, definitions, diagnostics, code actions and document symbols, and confirmed the websocket initialize response; no code-assist stub lines were logged.

## code completion and external transforms

`CodeCompletionService` is explicitly bound to `codeAssistProxyApi` in the operation extractor. The r17 traced regression verifies deduplication of repeated declarations and full-identifier legacy completions alongside the raw editor suffix contract. The assigned POST operation is live and verified through input-dependent compute.

- `POST /code-assist-proxy/api/code-completion` takes `{userCode:{raw:{code,cursor,language},type:"raw"}}` and returns `{completions}`: identifiers from `def`, `class`, `import` and similar declarations before the cursor plus Compass resource names, filtered by the identifier fragment under the cursor. With `type:"raw"`, suggestions contain only the untyped identifier suffix, because the inline editor inserts completion strings at a zero-width cursor range. Legacy requests without `type` retain full identifier suggestions. The shape is inferred from the client's `provideCompletions` call, which passes the entire editor text and numeric offset. `server/test/code-completion.test.ts` moves that offset in the same document and verifies both the visibility of declarations and the exact suffix inserted. It also checks multiple sorted suggestions, unmatched prefixes and already-complete identifiers. The r16 verification covers object-shaped cursor offsets and JavaScript function declarations as well. Tracing records input-dependent compute for this operation; no external model is needed for local identifier completion.
- `GET /code-completion/settings/{repositoryRid}` returns `{isEnabledByDefault}` from the repository settings in `server/lib/code-repo.ts`.
- `server/services/external-transforms-config.ts` owns `GET /external-transforms-preview-config/enabled`, `GET .../v2/enabled/{repositoryRid}`, `POST .../setup-external-transform`, `POST .../setup-source-external-transform` and `DELETE .../setup-external-transform`. setup stores one config per repository in the `external-transforms-config` KV namespace and turns on the repository's `isEnabledByDefault` setting. delete removes every config set up by the `On-Behalf-Of` caller and reverts that setting; if the header is absent, ownership falls back to the authenticated local user so one caller cannot delete another caller's setup accidentally. the request body shape is inferred (`repositoryRid`, optional `sourceRid`) because no bundle builds it.


## AIP completions

the editor's `codeCompletion/completeV2` request and `POST /code-completion` use the repository's `isEnabledByDefault` setting. when enabled and the caller can read the repository, they send the code around the cursor to `aipCompletionModel` or the first configured non-echo provider and return the generated insertion. otherwise they keep the local identifier completions. `server/test/aip-code-assist.test.ts` generates a function body, saves it to a work-state draft, edits that draft and inserts a second completion.

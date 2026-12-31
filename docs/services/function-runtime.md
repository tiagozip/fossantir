# function runtime

registered TypeScript, JavaScript and Python functions execute for real. the runtime is `server/lib/function-runtime.ts`, the source and signature live in `server/services/function-registry.ts`, and `executeFunctionVersion` in `server/services/function-executor.ts` calls the runtime for any spec whose locator type is `source`.

## registering

`registerSourceFunction({ functionRid?, displayName, apiName?, version?, source, language?, entry?, inputs?, output? })` adds a version. without `functionRid` it creates a function, with one it adds a version to it. when `version` is omitted the patch of the newest version is bumped. specs are kept sorted newest first by semver, prereleases below their release. `POST /function-registry/api/functions/source` takes the same body for registration over http.

`inputs` use the Conjure shape the registry already stores (`{ name, required, dataType }`). `output` is a dataType that the return value is coerced to. source is persisted with the other logic functions in the `function-registry` kv entry.

## running

`runFunction` takes source, signature and an input object. it transpiles the source with `Bun.Transpiler`, runs it in a Bun Worker inside a bubblewrap sandbox (`server/lib/function-sandbox/child.ts`) and returns `{ ok, value | error, logs, durationMs }`.

- entry is `export default`, the named `entry`, or the only exported function. arguments are passed positionally in signature order and `ctx` is appended last.
- inputs are validated against the signature: a missing required input or a wrong type fails with `invalidInputs` and the parameter names. the executor unwraps Conjure typed values first and wraps the result back when the request used them.
- output is coerced by dataType (`double`, `integer`, `string`, `boolean`, `optional`, `list`, `set`, objects). a value that cannot be coerced fails with `invalidOutput`.
- the wall clock limit defaults to 5000ms and terminates the worker (`timeout`). logs written before the kill are kept.
- the memory limit defaults to 256MB. the host polls the rss of the sandbox process tree every 20ms and kills it when growth since the worker became ready passes the limit (`memoryLimit`).
- `console.log/info/debug/warn/error` are captured (500 entries, 4000 characters each).
- `ctx.objects.page(objectSet, { pageSize, sort, pageToken })` returns `{ objects, nextPageToken, total }` and `ctx.objects.load(rids)` returns rows keyed by rid, both through `object-set-service`. at most 200 ctx calls per run.

## Python functions

Set `language: "python"` in the source registration request. `entry` names a callable, or defaults to the only function defined by the source. Arguments follow signature order, coroutines are awaited, and JSON-compatible returns use the same output coercion as JavaScript. Python functions require Linux with `bubblewrap` and `/usr/bin/python3`. They run with an isolated network and process namespace, a read-only system runtime and a private temporary directory, without inheriting application secrets. They have a wall-clock timeout and process resource limits. The runtime does not provide an ontology `ctx` or install per-function dependencies.

## JavaScript isolation

each run spawns `bwrap --unshare-all --cap-drop ALL` with read-only `/usr`, `/lib`, `/lib64` and the bun binary, a private `/tmp`, and no application environment. inside it a small bun process starts the worker and relays its messages to the host as json lines on stdio, so `ctx` rpc calls are answered by the host and nothing else crosses. the compile-time checks and the removed globals stay, but they are not the boundary: code that rebuilds `import()` through the `Function` constructor can load `node:fs` or `node:child_process`, and the sandbox is what keeps that away from the host filesystem, network and secrets. without bubblewrap, javascript and typescript functions fail with a runtime error, like python functions do.

## executor results

success keeps the existing `{ type: "success", success: { returnValue } }` shape. failures keep the existing shapes: `invalidInputs` with `parameterId` entries, and `runtimeError` with `message`, `parameters: { errorType, errorName? }`, `stacktrace` and `logs`. `errorType` is one of `compile`, `timeout`, `memoryLimit`, `runtime`, `invalidOutput`. sync responses also carry a top level `logs` array. async execution and the orchestrator process wiring are unchanged.

## not covered

- no client screen registers source yet, so registration is through the module or the http endpoint above.
- ctx has no writes, actions or ontology edits.
- success logs are not stored on async executions.

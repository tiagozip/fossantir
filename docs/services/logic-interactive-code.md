# logic interactive code

`POST /eddie-logic-executor/api/execute-interactive-code` implements `LogicInteractiveCodeExecutorService.executeFunction`. The client sends one `index.ts` source file, `parameters` and an output data type. The service runs it in the existing restricted Bun function worker from `server/lib/function-runtime.ts` with a 5 s timeout and 128 MB limit.

Success returns `{executionResult:{type:"success",success:{returnValue}},logs}`; strings use the client's literal shape `{type:"string",string}`. Compile, runtime and output-validation failures return `{type:"failed",failed}` as required by the bundle's `ILogicInteractiveCodeExecutionResult` union. Imports, network, process and Bun APIs are blocked by the runtime. `server/test/logic-interactive-code.test.ts` checks computed outputs, typed parameter decoding with two different inputs, and a thrown error; traces record worker execution.

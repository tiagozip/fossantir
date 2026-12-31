import { expect, test } from "bun:test";
import executor from "../services/function-executor";

const rid = "ri.function-registry.main.function.sum-order-amounts";
const call = async (path: string, payload: unknown) => {
 const url = new URL(`http://localhost/function-executor/api${path}`);
 const response = await executor.handle({path: url.pathname, url, method: "POST", req: new Request(url, {method:"POST"}), body: async () => payload});
 if (!response) throw new Error(`Unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("typed and untyped batch inputs compute each result", async () => {
 const typed = await call(`/functions/${rid}/versions/1.1.0/executeBatchInputs`, {batchInputs: [{amounts: {type:"list", list:{values:[{type:"double", double:5}, {type:"double", double:7}]}}}, {amounts:{type:"integer", integer:4}}]});
 expect(typed.executionResult.success.results).toEqual([{returnValue:{type:"integer",integer:12}}, {returnValue:{type:"integer",integer:4}}]);
 const otherTyped = await call(`/functions/${rid}/versions/1.1.0/executeBatchInputs`, {batchInputs: [{amounts:{type:"integer",integer:8},discountRate:{type:"double",double:0.5}}]});
 expect(otherTyped.executionResult.success.results).toEqual([{returnValue:{type:"integer",integer:4}}]);
 const raw = await call(`/functions/${rid}/versions/1.1.0/executeBatchInputsUntyped`, {batchInputs:[{amounts:[3,7], discountRate:0.2}, {amounts:[9]}]});
 expect(raw.executionResult.success.results).toEqual([{returnValue:8},{returnValue:9}]);
 const otherRaw = await call(`/functions/${rid}/versions/1.1.0/executeBatchInputsUntyped`, {batchInputs:[{amounts:[3,7]}]});
 expect(otherRaw.executionResult.success.results).toEqual([{returnValue:10}]);
});

test("completion persists a reported result visible through polling", async () => {
 const start = await call(`/functions/${rid}/versions/1.1.0/executeAsync`, {parameters:{amounts:[1]}});
 await call("/executeAsync/completion", {executionId:start.executionId, executionResult:{type:"success",success:{returnValue:42}}});
 const result = await call("/executeAsync/result", {executionId:start.executionId});
 expect(result.status).toBe("SUCCEEDED");
 expect(result.executionResult.succeeded.result.returnValue).toBe(42);
});

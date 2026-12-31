import { expect, test } from "bun:test";
import fde from "../services/ai-fde";

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(path, "http://localhost");
 const response = await fde.handle({url, path: url.pathname, method, req: new Request(url, {method}), body: async () => payload});
 expect(response?.status).toBe(200);
 return response?.json();
};

const request = (text: string) => ({
 function: {
  definition: {id: "format", arguments: {subject: {}}},
  implementation: {
   transforms: [{id: "message", transformId: "inlineStringFormat", arguments: {content: {type: "composite", composite: {type: "list", list: {elements: [{type: "string", string: {value: "Hello "}}, {type: "reference", reference: {parameterId: "subject"}}]}}}}}],
   outputs: {type: "single", single: {instantiatedTransformId: "message", outputParameterId: "output"}},
  },
 },
 arguments: {subject: {type: "string", string: {value: text}}},
});

test("logic REST execution computes outputs and stores async node results", async () => {
 const production = await call("POST", "/ai-fde/api/execute", request("Ada"));
 expect(production.executionResult.success.returnValue.literal.string.value).toBe("Hello Ada");
 const synchronous = await call("POST", "/ai-fde/api/execute-synchronous", request("Lin"));
 expect(synchronous.executionResult.success.returnValue.literal.string.value).toBe("Hello Lin");
 const queued = await call("POST", "/ai-fde/api/execute-async", request("Grace"));
 const node = await call("GET", `/ai-fde/api/execute-async/${queued.executionId}/node/message/result`);
 expect(node.result.output.literal.string.value).toBe("Hello Grace");
});

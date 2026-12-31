import { expect, test } from "bun:test";
import service from "../services/logic-interactive-code";

const run = async (content: string, parameters: Record<string, unknown> = {}) => {
 const url = new URL("http://localhost/eddie-logic-executor/api/execute-interactive-code");
 const response = await service.handle({url, path: url.pathname, method: "POST", req: new Request(url, {method: "POST"}), body: async () => ({files: [{content, path: "index.ts"}], parameters, output: {type: "single", single: {dataType: {type: "string", string: {}}}}})});
 expect(response?.status).toBe(200);
 return response?.json();
};

test("interactive code executes TypeScript in the function worker", async () => {
 const first = await run("export default () => ['a', 'b'].join('-')");
 expect(first.executionResult).toEqual({type: "success", success: {returnValue: {type: "string", string: "a-b"}}});
 const second = await run("export default () => String(6 * 7)");
 expect(second.executionResult.success.returnValue.string).toBe("42");
 const failed = await run("export default () => { throw new Error('nope') }");
 expect(failed.executionResult.type).toBe("failed");
 expect(failed.executionResult.failed.message).toBe("nope");
 const parameterized = await run("export default (value: string) => value.toUpperCase()", {value: {type: "string", string: "hello"}});
 expect(parameterized.executionResult.success.returnValue).toEqual({type: "string", string: "HELLO"});
 const different = await run("export default (value: string) => value.toUpperCase()", {value: {type: "string", string: "world"}});
 expect(different.executionResult.success.returnValue.string).toBe("WORLD");
});

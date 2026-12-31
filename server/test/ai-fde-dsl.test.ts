import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => payload,
	});
	if (!response) throw new Error("unhandled");
	expect(response.status).toBe(200);
	return response.json();
};
const dsl = (program: string) => ({ program, typedInputs: [{ name: "x", type: "NUMBER" }] });

test("dsl operations compile, validate and evaluate inputs", async () => {
	for (const [valid, invalid] of [["x + 2", "x +"], ["x * 3", "unknown"]]) {
		const checks = await call("/v1/dsl/batch/check", [dsl(valid), dsl(invalid)]);
		expect(checks.map((entry: any) => entry.isValid)).toEqual([true, false]);
		const compiled = await call("/v1/dsl/batch/compile", [dsl(valid), dsl(invalid)]);
		expect(compiled.map((entry: any) => entry.type)).toEqual(["compiledProgram", "diagnostics"]);
		expect((await call("/v1/dsl/compile", dsl(valid))).type).toBe("compiledProgram");
		expect((await call("/v1/dsl/compile", dsl(invalid))).type).toBe("diagnostics");
		const evaluated = await call("/v1/dsl/batch/evaluate", [
			{ dslClosure: dsl(valid), evaluations: [{ arguments: [4] }] },
			{ dslClosure: dsl(invalid), evaluations: [{ arguments: [1] }] },
		]);
		expect(evaluated[0].results).toEqual([valid === "x + 2" ? 6 : 12]);
		expect(evaluated[1].type).toBe("diagnostics");
	}
});

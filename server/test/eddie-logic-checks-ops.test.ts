import { expect, test } from "bun:test";
import eddie from "../services/eddie";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const response = await eddie.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => payload });
	expect(response?.status).toBe(200);
	return response?.json();
};

const fn = (transformId: string) => ({ definition: { id: `fn-${transformId}`, arguments: {} }, implementation: { transforms: [{ id: "value", transformId, arguments: { literal: { type: "literal", literal: { type: "string", string: { value: "hello" } } } } }], outputs: { type: "single", single: { instantiatedTransformId: "value", outputParameterId: "output" } } } });

test("logic check validates and executes functions", async () => {
	const valid = await call("/logic/checks/check", { function: fn("literalIdentity") });
	const invalid = await call("/logic/checks/check", { function: fn("missingTransform") });
	expect(valid.result.type).toBe("success");
	expect(valid.result.success.transforms.value.contracts.output).toBeDefined();
	expect(invalid.result.type).toBe("error");
	expect(invalid.result.error.transforms.value.error.errors[0].type).toBe("transformNotFound");
});

test("publishability derives errors from each function graph", async () => {
	const valid = fn("literalIdentity");
	const invalid = fn("missingTransform");
	const result = await call("/logic/checks/check-publishable", { functions: [valid, invalid] });
	expect(result.resultsByFunction[valid.definition.id].type).toBe("publishable");
	expect(result.resultsByFunction[invalid.definition.id].type).toBe("notPublishable");
	expect(result.resultsByFunction[invalid.definition.id].notPublishable.checkResult.type).toBe("error");
	const repaired = await call("/logic/checks/check-publishable", { functions: [{ ...invalid, implementation: valid.implementation }] });
	expect(repaired.resultsByFunction[invalid.definition.id].type).toBe("publishable");
});

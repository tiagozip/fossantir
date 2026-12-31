import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method = "POST", input?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const variable = (variableId: string) => ({ type: "variable", variable: { variableId } });
const reference = (referenceId: string) => ({ type: "reference", reference: { referenceId } });

test("migration previews a saveable failure guard without modifying the current module", async () => {
	const created = await call("/carbon-server/api/modules/v2", "POST", { defaultName: "Migration preview", parentFolderRid: "ri.compass.main.folder.proj-demo" });
	expect(created.status).toBe(200);
	const { module } = await created.json();
	const rid = module.rid;
	const carbon = `/carbon-server/api/migrations/${rid}/failed-transforms/prepare`;
	const aiFde = `/ai-fde/api/migrations/${rid}/failed-transforms/prepare`;
	const noChanges = await call(carbon);
	expect(noChanges.ok).toBe(true);
	expect(await noChanges.json()).toBeNull();

	const number = { type: "number", number: {} };
	const input = { id: "source", type: number, value: { type: "function", function: {} } };
	const staticInput = { id: "constant", type: number, value: { type: "staticValue", staticValue: { type: "number", number: 5 } } };
	const originalTransform = { referenceId: "sum", operation: { type: "add", add: { values: [variable("source"), variable("constant")] } } };
	const transform = { id: "sum", type: number, value: { type: "transformList", transformList: { transforms: [originalTransform] } } };
	const definition = { ...module.definition, variableDefinitions: { source: input, constant: staticInput, sum: transform } };
	const update = (next: unknown, version: string) => call(`/carbon-server/api/modules/v4/${rid}`, "PUT", { definition: next, metadata: module.metadata, expectedVersion: version });
	const saved = await update(definition, module.metadata.version);
	expect((await saved.json()).success.moduleVersion).toBe("0.0.2");

	for (const path of [carbon, aiFde]) {
		const response = await call(path);
		expect(response.status).toBe(200);
		const next = await response.json();
		const { source, constant, sum } = next.variableDefinitions;
		expect(source).toEqual(input);
		expect(constant).toEqual(staticInput);
		const [failed, safe, add] = sum.value.transformList.transforms;
		expect(failed).toEqual({ referenceId: expect.any(String), inlined: true, operation: { type: "isFailed", isFailed: { value: variable("source") } } });
		expect(safe).toEqual({ referenceId: expect.any(String), inlined: true, operation: { type: "ifElse", ifElse: { outputType: number, ifClause: { condition: reference(failed.referenceId), output: { type: "undefined", undefined: {} } }, elseIfClauses: [], elseClause: { output: variable("source") } } } });
		expect(add).toEqual({ referenceId: "sum", operation: { type: "add", add: { values: [reference(safe.referenceId), variable("constant")] } } });
		expect(next.layout).toEqual(definition.layout);
	}

	const latest = await call(`/carbon-server/api/modules/v2/${rid}/versions-latest`);
	expect((await latest.json()).module.definition.variableDefinitions).toEqual(definition.variableDefinitions);
	const preview = await (await call(carbon)).json();
	expect((await (await update(preview, "0.0.2")).json()).success.moduleVersion).toBe("0.0.3");
	expect(await (await call(carbon)).json()).toBeNull();
	const missing = await call("/carbon-server/api/migrations/ri.workshop.main.module.nonexistent/failed-transforms/prepare");
	expect(missing.status).toBe(404);
});

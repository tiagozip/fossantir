import { beforeAll, expect, test } from "bun:test";
import { setDependencies } from "../lib/dependency-graph";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

test("workflow provenance follows registered dependencies in both directions", async () => {
	const dependent = `ri.flow.main.workflow.${crypto.randomUUID()}`;
	const dependency = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	await setDependencies(dependent, [{ rid: dependency }]);
	const call = async (path: string, input: unknown) => {
		const url = new URL(`http://localhost/flow/api${path}`);
		const response = await dispatch(new Request(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(input),
		}), url, url.pathname);
		if (!response) throw new Error("unhandled");
		expect(response.status).toBe(200);
		return response.json();
	};
	const nodes = [ { id: "workflow", entity: { type: "workflow", workflow: { rid: dependent } } }, { id: "dataset", entity: { type: "dataset", dataset: { rid: dependency } } } ];
	const unrelated = { id: "unrelated", entity: { type: "dataset", dataset: { rid: `ri.foundry.main.dataset.${crypto.randomUUID()}` } } };
	const isolated = await call("/workflow-dependency/nodeProvenance", { nodes: [unrelated] });
	expect(isolated.dependencies.unrelated).toEqual([]);
	expect(isolated.dependents.unrelated).toEqual([]);
	const result = await call("/workflow-dependency/nodeProvenance", { nodes });
	expect(result.dependencies.workflow[0].dependency.unredacted.dataset.rid).toBe(dependency);
	expect(result.dependents.dataset[0].dependent.unredacted.dataset.rid).toBe(dependent);
	expect(result.dependencies.dataset).toEqual([]);
	const property = await call("/workflow-dependency/propertyProvenance", { node: nodes[1] });
	expect(property.dependents.dataset[0].dependent.unredacted.dataset.rid).toBe(dependent);
	await setDependencies(dependent, []);
	expect((await call("/workflow-dependency/nodeProvenance", { nodes })).dependencies.workflow).toEqual([]);
	expect((await call("/workflow-dependency/propertyProvenance", { node: nodes[1] })).dependents.dataset).toEqual([]);
});

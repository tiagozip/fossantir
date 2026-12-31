import { expect, test } from "bun:test";
import { kvGet } from "../db";
import flow from "../services/flow";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await flow.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("quick graph stores different workflows by id", async () => {
	const id = await call("POST", "/flow/api/workflow-builder-quick-graph", { workflow: { nodes: [{ id: "source-one" }] }, layOutOnLoad: false });
	const other = await call("POST", "/flow/api/workflow-builder-quick-graph", { workflow: { nodes: [{ id: "source-two" }] } });
	expect(id).not.toBe(other);
	expect(await call("GET", `/flow/api/workflow-builder-quick-graph/${id}`)).toEqual({ workflow: { nodes: [{ id: "source-one" }] }, layOutOnLoad: false });
	expect(await call("GET", `/flow/api/workflow-builder-quick-graph/${other}`)).toEqual({ workflow: { nodes: [{ id: "source-two" }] }, layOutOnLoad: true });
	expect(await kvGet("flow-quick-graph", id)).toMatchObject({ rid: id, workflow: { nodes: [{ id: "source-one" }] }, layOutOnLoad: false });
});

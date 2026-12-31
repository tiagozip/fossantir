import { expect, test } from "bun:test";
import solutionDesign from "../services/solution-design";

const request = async (path: string, method = "GET", payload?: object) => {
	const url = new URL(path, "http://localhost");
	const response = await solutionDesign.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled request: ${path}`);
	return response;
};

test("GET /solution-design/api/pattern/{patternRid} retrieves the generated diagram by RID", async () => {
	const metadata = { name: "Warehouse handoff", nodes: [{ id: "handoff" }], edges: [] };
	const created = await request("/solution-design/api/pattern/generate", "POST", {
		diagramMetadata: metadata,
		category: "WORKFLOW",
	});
	expect(created.status).toBe(200);
	const { patternRid } = await created.json();
	const fetched = await request(`/solution-design/api/pattern/${encodeURIComponent(patternRid)}`);
	expect(fetched.status).toBe(200);
	expect(await fetched.json()).toMatchObject({
		patternRid,
		category: "WORKFLOW",
		pattern: { rid: patternRid, diagramMetadata: metadata },
	});
	expect((await request("/solution-design/api/pattern/ri.solution-design.main.pattern.missing")).status).toBe(404);
});

import { expect, test } from "bun:test";
import solutionDesign from "./solution-design";

const request = async (path: string, method = "GET", data?: object) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		...(data ? { body: JSON.stringify(data) } : {}),
	});
	const response = await solutionDesign.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => data ?? {},
	});
	return response as Response;
};

test("GET /solution-design/api/patterns returns seeded patterns", async () => {
	const res = await request("/solution-design/api/patterns");
	expect(res.status).toBe(200);
	const data = await res.json();
	expect(data.values).toBeInstanceOf(Array);
	expect(data.values.length).toBeGreaterThan(0);
	
	const pattern = data.values[0];
	expect(pattern.rid).toBeString();
	expect(pattern.patternRid).toBeString();
	expect(pattern.name).toBeString();
	expect(pattern.diagramMetadata).toBeObject();
});

test("GET /solution-design/api/pattern/{patternRid} returns specific pattern", async () => {
	const resList = await request("/solution-design/api/patterns");
	const dataList = await resList.json();
	const patternRid = dataList.values[0].patternRid;

	const res = await request(`/solution-design/api/pattern/${encodeURIComponent(patternRid)}`);
	expect(res.status).toBe(200);
	const data = await res.json();
	expect(data.rid).toBe(patternRid);
	expect(data.name).toBe(dataList.values[0].name);
});

test("a marketplace product version without packaged diagrams lists none", async () => {
	const res = await request("/solution-design/api/diagram/marketplace/some-marketplace-rid/productVersionId/some-version-id");
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual([]);
});

test("generating a diagram returns it without publishing the prompt as a shared pattern", async () => {
	const generated = await (
		await request("/solution-design/api/diagram/generate", "POST", { workflowDescription: "Private receiving workflow" })
	).json();
	expect(generated.diagramMetadata.name).toBe("Private receiving workflow");
	expect(generated.diagramMetadata.nodes.length).toBeGreaterThan(0);
	const listed = await (await request("/solution-design/api/patterns")).json();
	expect(listed.values.some((pattern: { name: string }) => pattern.name === "Private receiving workflow")).toBeFalse();
	const published = await (
		await request("/solution-design/api/pattern/generate", "POST", { name: "Warehouse flow", nodes: [{ id: "receiving" }], edges: [] })
	).json();
	const after = await (await request("/solution-design/api/patterns")).json();
	expect(after.values.some((pattern: { rid: string }) => pattern.rid === published.rid)).toBeTrue();
});

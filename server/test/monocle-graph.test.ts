import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { setDependencies } from "../lib/dependency-graph";
import { me, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const legacyGraphPath = "/monocle/api/links";
const request = async (path: string, data: unknown) => {
	const url = new URL(`http://localhost${path === "/links" ? legacyGraphPath : `/monocle/api${path}`}`);
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(data),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("lineage variants follow registered upstream and downstream edges", async () => {
	const rids = Array.from({ length: 4 }, () => `ri.foundry.main.dataset.${crypto.randomUUID()}`);
	const [source, middle, output, unrelated] = rids;
	const stamp = new Date().toISOString();
	for (const rid of rids) resources.push({ rid, name: rid, parent: null, type: "dataset", createdBy: me.id, createdAt: stamp, updatedAt: stamp });
	try {
		await setDependencies(middle, [{ rid: source }]);
		await setDependencies(output, [{ rid: middle }]);
		for (const path of ["/links/downstreamObjects", "/links/downstreamObjectsV2", "/links/downstreamObjectsV3"]) {
			expect(await request(path, { resourceIdentifiers: [source, unrelated] })).toEqual([middle, output]);
			expect(await request(path, { resourceIdentifiers: [output, "missing"] })).toEqual([]);
		}
		const incoming = { resourceIdentifier: source, linkDirection: "INCOMING" };
		const outgoing = { resourceIdentifier: output, linkDirection: "OUTGOING" };
		const nodes = (links: unknown[]) => ({ nodes: [{ resourceIdentifier: middle, links: links.map(datasetLink => ({ type: "datasetLink", datasetLink })) }] });
		for (const path of ["/links", "/links/graphV2"]) {
			expect(await request(path, { resourceIdentifiers: [middle] })).toEqual(nodes([incoming, outgoing]));
		}
		expect(await request("/links/source", { resourceIdentifiers: [middle] })).toEqual(nodes([incoming]));
		for (const path of ["/links/hierarchy", "/links/hierarchyV2"]) {
			expect(await request(path, { resourceIdentifiers: [middle] })).toEqual({ ancestors: { [middle]: 0, [source]: 1 }, descendants: { [middle]: 0, [output]: 1 } });
			expect(await request(path, { resourceIdentifiers: [output, "missing"] })).toEqual({ ancestors: { [output]: 0, [middle]: 1, [source]: 2 }, descendants: { [output]: 0 } });
		}
		for (const path of ["/links/intersection", "/links/intersectionV2"]) {
			expect(await request(path, { resourceIdentifiers: [source, output, unrelated], type: "BETWEEN" })).toEqual([source, middle, output]);
		}
		const persisted = await kvGet<Array<{ dependent: string; dependency: string }>>("fossantir", "dependency-graph");
		expect(persisted).toContainEqual({ dependent: output, dependency: middle });
		await setDependencies(output, [{ rid: source }]);
		for (const path of ["/links", "/links/graphV2", "/links/source"]) {
			expect(await request(path, { resourceIdentifiers: [output] })).toEqual({
				nodes: [{ resourceIdentifier: output, links: [{ type: "datasetLink", datasetLink: incoming }] }],
			});
		}
		for (const path of ["/links/downstreamObjects", "/links/downstreamObjectsV2", "/links/downstreamObjectsV3"]) {
			expect(await request(path, { resourceIdentifiers: [middle] })).toEqual([]);
		}
		for (const path of ["/links/hierarchy", "/links/hierarchyV2"]) {
			expect(await request(path, { resourceIdentifiers: [middle], excludeDownstream: true })).toEqual({
				ancestors: { [middle]: 0, [source]: 1 }, descendants: { [middle]: 0 },
			});
		}
		for (const path of ["/links/intersection", "/links/intersectionV2"]) {
			expect(await request(path, { resourceIdentifiers: [middle, output], type: "BETWEEN" })).toEqual([]);
			expect(await request(path, { resourceIdentifiers: [output], type: "ANCESTORS" })).toEqual([output, source]);
			expect(await request(path, { resourceIdentifiers: [middle], type: "DESCENDANTS" })).toEqual([middle]);
		}
		expect(await request("/links", { resourceIdentifiers: [middle, middle, "missing"] })).toEqual(nodes([incoming]));
		expect(await request("/links/source", { resourceIdentifiers: [source] })).toEqual({
			nodes: [{ resourceIdentifier: source, links: [] }],
		});
		for (const path of ["/links/hierarchy", "/links/hierarchyV2"]) {
			expect(await request(path, { resourceIdentifiers: [source, output, source] })).toEqual({
				ancestors: { [source]: 0, [output]: 0 },
				descendants: { [source]: 0, [output]: 0, [middle]: 1 },
			});
		}
		expect(await request("/links", {})).toEqual({ nodes: [] });
		for (const path of ["/links/graphV2", "/links/source"]) {
			expect(await request(path, { resourceIdentifiers: [middle, middle, null, 3, {}] })).toEqual(nodes([incoming]));
			expect(await request(path, { resourceIdentifiers: "invalid" })).toEqual({ nodes: [] });
		}
		await setDependencies(source, [{ rid: output }]);
		for (const path of ["/links/downstreamObjects", "/links/downstreamObjectsV2", "/links/downstreamObjectsV3"]) {
			expect(await request(path, { resourceIdentifiers: [source, source] })).toEqual([middle, output]);
		}
		for (const path of ["/links/hierarchy", "/links/hierarchyV2"]) {
			expect(await request(path, { resourceIdentifiers: [source] })).toEqual({ ancestors: { [source]: 0, [output]: 1 }, descendants: { [source]: 0, [middle]: 1, [output]: 1 } });
		}
		for (const path of ["/links/intersection", "/links/intersectionV2"]) {
			expect(await request(path, { resourceIdentifiers: [source], type: "DESCENDANTS" })).toEqual([source, middle, output]);
		}
	} finally {
		await setDependencies(source, []);
		await setDependencies(middle, []);
		await setDependencies(output, []);
		for (const rid of rids) resources.splice(resources.findIndex(resource => resource.rid === rid), 1);
	}
});

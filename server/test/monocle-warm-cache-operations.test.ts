import { expect, test } from "bun:test";
import { pg } from "../db";
import { resources } from "../lib/store";
import search from "../services/monocle-search";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const res = await search.handle({ path, url, req: new Request(url, { method: "POST" }), method: "POST", body: async () => payload });
	if (!res) throw new Error(`Unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("MonocleSearchService warmCache loads database schemas used by search", async () => {
	const rid = `ri.foundry.main.dataset.cache-${crypto.randomUUID()}`;
	resources.push({ rid, name: "cache test", type: "dataset", parent: "ri.compass.main.folder.proj-demo", createdBy: "test", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	await pg.unsafe("insert into dataset_schemas (dataset_rid, branch_id, fields) values ($1, 'master', $2::jsonb)", [rid, JSON.stringify([{ name: "cached", type: "STRING" }])]);
	const query = { clause: { type: "inRids", inRids: [rid] }, fetchSchema: true };
	const route = "/foundry-search/api/monocle/v0/search";
	try {
		expect((await call(route, query)).hits[0].columns).toBeUndefined();
		await call("/foundry-search/api/monocle/v0/warmCache", {});
		expect((await call(route, query)).hits[0].columns.master).toEqual([{ name: "cached", type: "STRING" }]);
		await pg.unsafe("update dataset_schemas set fields = $2::jsonb where dataset_rid = $1", [rid, JSON.stringify([{ name: "refreshed", type: "INTEGER" }])]);
		await call("/foundry-search/api/monocle/v0/warmCache", {});
		expect((await call(route, query)).hits[0].columns.master).toEqual([{ name: "refreshed", type: "INTEGER" }]);
	} finally {
		await pg`delete from dataset_schemas where dataset_rid = ${rid}`;
		resources.splice(resources.findIndex((resource) => resource.rid === rid), 1);
		await call("/foundry-search/api/monocle/v0/warmCache", {});
	}
});

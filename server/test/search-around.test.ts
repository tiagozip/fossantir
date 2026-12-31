import { expect, test } from "bun:test";
import { byRid, resources, now } from "../lib/store";
import aiFde from "../services/ai-fde";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(path.startsWith("/ai-fde/api/") ? path : `/ai-fde/api${path}`, "http://localhost");
	const response = await aiFde.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

for (const base of ["/search-around", "/search-around/v2"]) {
	test(`${base} persists definitions, updates, duplicates and selective bulk reads`, async () => {
		const v2 = base.endsWith("v2");
		const definition = { steps: [{ id: "first", objectTypeRid: "ri.ontology.main.object-type.orders" }], parameters: {}, loops: [], startingObjectTypes: ["orders"] };
		const stamp = now();
		const parent = `ri.compass.main.folder.${crypto.randomUUID()}`;
		resources.push({ rid: parent, name: "Saved views", type: "compass-folder", parent: "ri.compass.main.folder.0", createdBy: "admin", createdAt: stamp, updatedAt: stamp });
		const created = await call("POST", v2 ? base : "/ai-fde/api/search-around", { name: "Orders", parentFolderRid: parent, searchAround: definition });
		expect(created.status).toBe(200);
		const rid = await created.json();
		expect(typeof rid).toBe("string");
		expect(byRid(rid)?.name).toBe("Orders");
		const first = await (await call("GET", `${base}/${rid}`)).json();
		expect(v2 ? first.searchAroundV2.steps : first.steps).toEqual(definition.steps);
		const updatedDefinition = { ...definition, steps: [{ id: "second", objectTypeRid: "ri.ontology.main.object-type.customers" }] };
		expect((await call("PUT", `${base}/${rid}`, { searchAround: updatedDefinition })).status).toBe(200);
		const updated = await (await call("GET", `${base}/${rid}`)).json();
		expect(v2 ? updated.searchAroundV2.steps : updated.steps).toEqual(updatedDefinition.steps);
		if (v2) {
			const old = await call("GET", `/search-around/v2/${rid}/1`);
			expect(old.status).toBe(200);
			expect((await old.json()).searchAroundV2.steps).toEqual(definition.steps);
			const latest = await call("GET", `/search-around/v2/${rid}/2`);
			expect(latest.status).toBe(200);
			expect((await latest.json()).searchAroundV2.steps).toEqual(updatedDefinition.steps);
			expect((await call("GET", `/search-around/v2/${rid}/99`)).status).toBe(404);
		}
		const duplicated = await call("POST", v2 ? `/ai-fde/api/search-around/v2/${rid}/duplicate` : `/ai-fde/api/search-around/${rid}/duplicate`, { name: "Copy", parentFolderRid: parent });
		expect(duplicated.status).toBe(200);
		const copyRid = await duplicated.json();
		expect(copyRid).not.toBe(rid);
		expect(byRid(copyRid)).toMatchObject({ name: "Copy", parent });
		const copy = await (await call("GET", `${base}/${copyRid}`)).json();
		expect(v2 ? copy.searchAroundV2.steps : copy.steps).toEqual(updatedDefinition.steps);
		if (v2) expect(copy.searchAroundV2.version).toBe(1);
		await call("PUT", `${base}/${copyRid}`, { searchAround: definition });
		const bulk = await call("POST", v2 ? "/ai-fde/api/search-around/v2/searchArounds" : "/ai-fde/api/search-around/searchArounds", { searchAroundRids: [rid, "missing"] });
		expect(bulk.status).toBe(200);
		const selected = (await bulk.json()).searchArounds;
		expect(Object.keys(selected)).toEqual([rid]);
		expect(v2 ? selected[rid].searchAroundV2.steps : selected[rid].steps).toEqual(updatedDefinition.steps);
		expect((await call("GET", `${base}/missing`)).status).toBe(404);
		expect((await call("PUT", `${base}/${rid}`, {})).status).toBe(400);
	});
}

import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import objectSets from "../services/object-set-service";

registerExtraSeed();
const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await objectSets.handle({ method: "PUT", path, url, req: new Request(url, { method: "PUT" }), body: async () => payload });
	expect(response?.status).toBe(200);
	return response!.json();
};
test("object loading returns stored properties and preserves missing positions", async () => {
	const page = await call("/object-set-service/api/objectSets/objects", { objectSet: { type: "base", base: { objectTypeId: "orders" } }, pageSize: 1 });
	expect(page.data).toHaveLength(1);
	const loaded = await call("/object-set-service/api/objects/load", { objectIdentifiers: [page.objectRids[0], "missing"] });
	expect(loaded.results[0].objectRid).toBe(page.objectRids[0]);
	expect(loaded.results[0].properties).toEqual(page.data[0].properties);
	expect(loaded.results[1]).toBeNull();
});

import { expect, test } from "bun:test";
import { pg } from "../db";
import { byRid } from "../lib/store";
import service from "../services/descriptions";

const call = async (payload: unknown) => {
	const path = "/compass/api/batch/descriptions";
	const url = new URL(`http://localhost${path}`);
	return (await service.handle({ req: new Request(url, { method: "POST" }), url, path, method: "POST", body: async () => payload }))!;
};

test("batch descriptions persist changes and validate the entire batch before writing", async () => {
	const rid = "ri.compass.main.folder.proj-demo";
	const other = "ri.compass.main.folder.proj-demo";
	expect((await call({ descriptions: { [rid]: { description: "batch edited", longDescription: "long text" } } })).status).toBe(204);
	expect(byRid(rid)?.description).toBe("batch edited");
	expect(byRid(rid)?.longDescription).toBe("long text");
	expect((await call({})).status).toBe(400);
	const rows = await pg`select description from resources where rid = ${rid}`;
	expect(rows[0].description).toBe("batch edited");
	expect((await call({ descriptions: [{ rid, description: "should not write" }, { rid: other, description: 42 }] })).status).toBe(400);
	expect(byRid(rid)?.description).toBe("batch edited");
	expect((await call({ descriptions: { [rid]: null } })).status).toBe(204);
	expect(byRid(rid)?.description).toBeUndefined();
	const cleared = await pg`select description, metadata from resources where rid = ${rid}`;
	expect(cleared[0].description).toBeNull();
	expect(cleared[0].metadata.longDescription).toBe("long text");
	expect((await call({ descriptions: { "ri.compass.main.folder.missing": "x" } })).status).toBe(404);
});

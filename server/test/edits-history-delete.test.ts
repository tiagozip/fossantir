import { beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { editLog } from "../services/edits";
import { admin, sendAs } from "./_as-user";

beforeAll(loadServices);

test("deleting edit history without object types is refused and keeps the log", async () => {
	const objectTypeRid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	editLog.push({ object: { objectTypeRid, primaryKey: { id: "1" } }, entry: { edit: { type: "create" }, attribution: { timestamp: new Date().toISOString(), user: admin.id }, editsVersion: "1" } });
	const path = "/actions/api/edits-history/actions/deleteEditsHistoryObjectTypes";
	const kept = () => editLog.some((row) => row.object.objectTypeRid === objectTypeRid);
	for (const body of [{}, { objectTypeRids: [] }]) {
		expect((await sendAs(admin, "POST", path, body)).status).toBe(400);
		expect(kept()).toBe(true);
	}
	expect((await sendAs(admin, "POST", path, { objectTypeRids: [objectTypeRid] })).data.deletedCount).toBe(1);
	expect(kept()).toBe(false);
});

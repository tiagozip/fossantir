import { expect, test } from "bun:test";
import backups from "../services/backup";
import edits, { editLog } from "../services/edits";
import type { Service } from "../router";

const call = async (service: Service, method: string, path: string, data: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method }), url, path, method, body: async () => data });
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("deleted edit history is backed up, queryable and extendable", async () => {
	const type = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	editLog.push({ object: { objectTypeRid: type, primaryKey: { id: "one" } }, entry: { edit: { type: "create", name: "tiny" }, attribution: { timestamp: new Date().toISOString(), user: "admin" }, editsVersion: "1" } });
	const deleted = await (await call(edits, "POST", "/edits/api/edits-history/actions/deleteEditsHistoryObjectTypes", { objectTypeRids: [type] })).json();
	expect(deleted.deletedCount).toBe(1);
	const list = await (await call(backups, "POST", "/ai-fde/api/backup/backups", { objectTypeRid: type, pageSize: 1 })).json();
	expect(list.backups.length).toBe(1);
	const id = list.backups[0].id;
	const stored = await (await call(backups, "GET", `/ai-fde/api/backup/${id}`)).json();
	expect(stored.payload.entry.edit.name).toBe("tiny");
	expect(stored.primaryKey).toEqual({ id: "one" });
	const expiration = new Date(Date.now() + 60 * 86400000).toISOString();
	expect((await call(backups, "POST", "/ai-fde/api/backup/extend", { backupId: id, expiration })).status).toBe(200);
	expect((await (await call(backups, "GET", `/ai-fde/api/backup/${id}`)).json()).expiration).toBe(expiration);
	expect((await call(backups, "POST", "/ai-fde/api/backup/extend", { backupId: id, expiration: stored.expiration })).status).toBe(400);
	expect((await (await call(backups, "POST", "/ai-fde/api/backup/backups", { objectTypeRid: "other" })).json()).backups).toEqual([]);
});

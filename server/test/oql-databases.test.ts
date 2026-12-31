import { expect, test } from "bun:test";
import { migrate } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { connections } from "../lib/store";
import service from "../services/oql-databases";

await migrate();
const tag = crypto.randomUUID();
const connection = `ri.fossantir.main.connection.${tag}`;
const other = `ri.fossantir.main.connection.${tag}-2`;
connections.push({ rid: connection, name: "first", type: "sqlite", config: { path: "/tmp/first" }, secretRef: null });
connections.push({ rid: other, name: "second", type: "sqlite", config: { path: "/tmp/second" }, secretRef: null });
const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ path: url.pathname, method, url, req: new Request(url, { method }), body: async () => data });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("database registration, paging, changes, permissions and deletion", async () => {
	const created = await (await call("/ai-fde/api/databases", "POST", { name: `z-${tag}`, connectionRid: connection })).json();
	const rid = created.databaseRid;
	expect(created.database.connectionRid).toBe(connection);
	expect((await (await call(`/ai-fde/api/databases/${rid}`)).json()).database.name).toBe(`z-${tag}`);
	expect((await (await call("/ai-fde/api/databases?limit=250")).json()).databases.some((item: { rid: string }) => item.rid === rid)).toBe(true);
	expect((await (await call("/ai-fde/api/databases?enrollmentRid=wrong")).json()).databases).toEqual([]);
	expect((await (await call(`/ai-fde/api/databases/${rid}`, "PUT", { name: "changed" })).json()).database.name).toBe("changed");
	expect((await (await call(`/ai-fde/api/databases/${rid}/connection`, "PUT", { connectionRid: other })).json()).database.connectionRid).toBe(other);
	expect((await call(`/ai-fde/api/databases/${rid}/connection`, "PUT", { connectionRid: "missing" })).status).toBe(400);
	expect((await (await call(`/ai-fde/api/databases/${rid}/permissions`, "PUT", { readers: ["reader"] })).json()).database.permissions.readers).toEqual(["reader"]);
	const reader = { ...fallbackUser, id: "reader", isAdmin: false, roles: [] };
	expect((await userContext.run(reader, () => call(`/ai-fde/api/databases/${rid}`))).status).toBe(200);
	expect((await userContext.run({ ...reader, id: "outsider" }, () => call(`/ai-fde/api/databases/${rid}`))).status).toBe(404);
	expect((await userContext.run(reader, () => call(`/ai-fde/api/databases/${rid}`, "PUT", { name: "bad" }))).status).toBe(403);
	expect((await call(`/ai-fde/api/databases/${rid}`, "DELETE")).status).toBe(204);
	expect((await call(`/ai-fde/api/databases/${rid}`)).status).toBe(404);
});

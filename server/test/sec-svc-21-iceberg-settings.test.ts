import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pg } from "../db";
import { claim } from "../lib/access";
import { connections } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const directory = mkdtempSync(join(tmpdir(), "sec21-icesettings-"));
const connectionRid = `ri.magritte..source.sec21-${crypto.randomUUID().slice(0, 8)}`;
let adminId = "";

beforeAll(async () => {
	await loadServices();
	const path = join(directory, "db.sqlite");
	new Database(path).close();
	const admin = await newUser("sec21-ice-admin", true);
	adminId = admin.id;
	connections.push({ rid: connectionRid, name: connectionRid, type: "sqlite", config: { path }, secretRef: null });
	await pg`insert into connections (rid, name, type, config, secret_ref) values (${connectionRid}, ${connectionRid}, 'sqlite', ${{ path } as object}, null) on conflict (rid) do nothing`;
	claim(connectionRid, "connection", { id: admin.id });
});

afterAll(async () => {
	rmSync(directory, { recursive: true, force: true });
	await pg`delete from connections where rid = ${connectionRid}`;
});

test("a non-admin cannot probe an admin's connection through iceberg test-connection", async () => {
	const mallory = await newUser("sec21-ice-mallory");
	const response = await call(mallory, "GET", `/ai-fde/api/settings/test-connection/${connectionRid}`);
	expect([403, 404]).toContain(response.status);
});

test("an admin can still run the connection test", async () => {
	const admin = { id: adminId, username: "sec21-ice-admin", displayName: "a", email: "", isAdmin: true };
	const response = await call(admin, "GET", `/ai-fde/api/settings/test-connection/${connectionRid}`);
	expect(response.status).toBe(200);
	expect((await response.json()).type).toBe("success");
});

test("only admins can change enrollment-wide iceberg settings", async () => {
	const mallory = await newUser("sec21-ice-settings-mallory");
	const admin = { id: adminId, username: "sec21-ice-admin", displayName: "a", email: "", isAdmin: true };
	const path = "/ai-fde/api/settings/v2/enrollment/ri.control-panel.main.enrollment.fossantir";
	expect((await call(admin, "POST", path, { marker: "admin" })).status).toBe(200);
	const denied = await call(mallory, "POST", path, { marker: "mallory" });
	expect(denied.status).toBe(403);
	expect((await (await call(mallory, "GET", path)).json()).marker).toBe("admin");
	const stray = await call(mallory, "POST", "/ai-fde/api/settings/enrollment/ri.control-panel.main.enrollment.stray", { marker: "mallory" });
	expect(stray.status).toBe(403);
	expect((await (await call(admin, "GET", "/ai-fde/api/settings/enrollment/ri.control-panel.main.enrollment.stray")).json()).marker).toBeUndefined();
});

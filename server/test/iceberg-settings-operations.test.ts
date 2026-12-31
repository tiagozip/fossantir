import { expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { connections, resources } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import type { Service } from "../router";
import aiFde from "../services/ai-fde";

const base = "/ai-fde/api";
const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await (aiFde as Service).handle({
		req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload,
	});
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, body: await response.json() as any };
};

test("enrollment settings persist independently in both versions and feed table lookups", async () => {
	const v1 = `/settings/enrollment/${enrollmentRid}`;
	const v2 = `/settings/v2/enrollment/${enrollmentRid}`;
	const table = "ri.compass.main.dataset.iceberg-test";
	const folder = "ri.compass.main.folder.iceberg-test";
	resources.push({ rid: folder, parent: "ri.compass.main.folder.0", type: "folder", name: "test" } as any);
	resources.push({ rid: table, parent: folder, type: "dataset", name: "test table" } as any);
	try {
		expect((await call(v1, "POST", { enabled: true, format: "parquet" })).status).toBe(200);
		expect((await kvGet("iceberg-settings", `enrollment:v1:${enrollmentRid}`))).toEqual({ enabled: true, format: "parquet" });
		expect((await call(v1)).body).toEqual({ enabled: true, format: "parquet" });
		expect((await call(v2, "POST", { enabled: false, format: "orc" })).status).toBe(200);
		expect((await call(v2)).body.format).toBe("orc");
		expect((await call(v1)).body.format).toBe("parquet");
		expect((await call(`/settings/tables/${table}`)).body.format).toBe("parquet");
		expect((await call(`/settings/v2/tables/${table}`)).body.format).toBe("orc");
		await kvSet("iceberg-settings", `folder:v2:${folder}`, { format: "avro" });
		await kvSet("iceberg-settings", `table:v2:${table}`, { enabled: true });
		expect((await call(`/settings/v2/tables/${table}`)).body).toMatchObject({ format: "avro", enabled: true });
		const folders = await call("/settings/folders/settings", "POST", { folderRids: [folder, table] });
		expect(folders.body[table].format).toBe("avro");
		expect(folders.body[folder].format).toBe("avro");
	} finally {
		resources.splice(resources.findIndex((r) => r.rid === table), 1);
		resources.splice(resources.findIndex((r) => r.rid === folder), 1);
	}
});

test("connection diagnostics test real configured connections", async () => {
	const rid = "ri.connectivity.main.connection.iceberg-test";
	const connection = { rid, name: "local", type: "postgres" as const, config: { url: process.env.FOSSANTIR_PG }, secretRef: null };
	connections.push(connection);
	await pg`insert into connections (rid, name, type, config, secret_ref) values (${rid}, ${connection.name}, ${connection.type}, ${connection.config}, null) on conflict (rid) do update set config = excluded.config`;
	try {
		const result = await call("/settings/test-connection/ri.connectivity.main.connection.iceberg-test");
		expect(result.status).toBe(200);
		expect(result.body.type).toBe("success");
		expect(result.body.success.version).toContain("PostgreSQL");
		const invalidUrl = new URL(String(connection.config.url));
		invalidUrl.password = "wrong";
		await pg`update connections set config = ${{ url: invalidUrl.href }} where rid = ${rid}`;
		const failed = await call("/settings/test-connection/ri.connectivity.main.connection.iceberg-test");
		expect(failed.body.type).toBe("failure");
		expect(failed.body.failure.message).toBeString();
		expect((await call("/settings/test-connection/missing")).status).toBe(404);
	} finally {
		connections.splice(connections.findIndex((c) => c.rid === rid), 1);
		await pg`delete from connections where rid = ${rid}`;
	}
});

import { SQL } from "bun";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

test("Gotham map POST and PUT persist layer appearance in PostgreSQL", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "fossantir-gaia-appearance-"));
	const name = `fossantir_test_appearance_${process.pid}`;
	const database = `${process.env.TEST_DB_PREFIX ?? ""}${name}`;
	const password = "gaia-appearance-test";
	let server: Awaited<ReturnType<typeof startServer>> | undefined;
	let sql: SQL | undefined;
	try {
		server = await startServer(name, {
			FOSSANTIR_ADMIN_USERNAME: "admin",
			FOSSANTIR_ADMIN_PASSWORD: password,
			FOSSANTIR_DATA_DIR: scratch,
			FOSSANTIR_GOTHAM_STATE: scratch,
		});
		const { origin, pg } = server;
		const { cookie } = await login(origin, "admin", password);
		sql = new SQL(pg);
		const call = async (method: string, path: string, body?: unknown) => {
			const response = await fetch(`${origin}${path}`, {
				method,
				headers: { cookie, origin, "content-type": "application/json" },
				body: body === undefined ? undefined : JSON.stringify(body),
			});
			const payload = await response.json();
			if (!response.ok) throw new Error(`${method} ${path} returned ${response.status}: ${JSON.stringify(payload)}`);
			return payload;
		};
		const maps = "/gotham/api/v1/maps";
		const layer = { type: "airports", visible: true };
		const legacyLayer = { type: "ports", visible: false };
		const layers = [{ ...layer, appearance: { symbol: "cube", size: 24, labels: ["code"] } }, legacyLayer];
		const map = await call("POST", maps, { title: "Airport map", layers });
		expect(map.id).toMatch(/^ri\.gotham-artifact\.0-0\.gaia-map\./);
		const mapPath = `${maps}/${map.id}`;
		expect((await call("GET", mapPath)).layers).toEqual(layers);
		const [created] = await sql`select data->'layers' as layers from gotham_items where kind = 'maps' and id = ${map.id}`;
		expect(created?.layers).toEqual(layers);

		const updated = [{ ...layer, appearance: { symbol: "square", size: 16, labels: ["name"] } }, legacyLayer];
		expect((await call("PUT", mapPath, { layers: updated })).layers).toEqual(updated);
		expect((await call("GET", mapPath)).layers).toEqual(updated);
		const [stored] = await sql`select data->'layers' as layers from gotham_items where kind = 'maps' and id = ${map.id}`;
		expect(stored?.layers).toEqual(updated);
	} finally {
		await sql?.close();
		await server?.stop();
		const base = process.env.FOSSANTIR_PG ?? "postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test";
		const admin = new SQL(base.replace(/\/[^/]+$/, "/postgres"));
		try {
			await admin.unsafe(`drop database if exists "${database.replaceAll('"', '""')}" with (force)`);
		} finally {
			await admin.close();
			rmSync(scratch, { recursive: true, force: true });
		}
	}
}, 180_000);

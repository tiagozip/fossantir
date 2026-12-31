import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createConnector, sync } from "../lib/connectors";
import { familyKind, readState, resetState, resolveConfig } from "../lib/family/core";
import { previewRows } from "../lib/dataset-rows";
import "../lib/family/kinds";
import { fakeMssql } from "./family-mssql-fake";
import {
	batchPayload,
	login7Payload,
	packetize,
	parseResponse,
	preloginPayload,
	TdsConnection,
} from "../lib/family/tds";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const host = process.env.FOSSANTIR_TEST_MSSQL_HOST ?? "";
const port = Number(process.env.FOSSANTIR_TEST_MSSQL_PORT ?? 1433);
const password = process.env.FOSSANTIR_TEST_MSSQL_PASSWORD ?? "";

describe("tds framing", () => {
	test("packetize splits long messages and marks the last packet", () => {
		const out = packetize(0x01, Buffer.alloc(10000, 1));
		expect(out[0]).toBe(1);
		expect(out[1]).toBe(0);
		expect(out.readUInt16BE(2)).toBe(4096);
		const second = out.subarray(4096);
		expect(second[1]).toBe(0);
		expect(second[6]).toBe(2);
		const third = second.subarray(4096);
		expect(third[1]).toBe(1);
		expect(third.readUInt16BE(2)).toBe(10000 - 2 * 4088 + 8);
	});

	test("prelogin advertises no encryption", () => {
		const p = preloginPayload();
		expect(p[0]).toBe(0);
		const offset = p.readUInt16BE(5 + 1);
		expect(p[offset]).toBe(2);
	});

	test("login7 obfuscates the password and sets the tds version", () => {
		const p = login7Payload({
			host: "h",
			port: 1,
			user: "sa",
			password: "ab",
		});
		expect(p.readUInt32LE(0)).toBe(p.length);
		expect(p.readUInt32LE(4)).toBe(0x74000004);
		const at = p.readUInt16LE(36 + 8);
		expect(p.readUInt16LE(36 + 10)).toBe(2);
		expect([...p.subarray(at, at + 4)]).toEqual([
			((0x61 & 0x0f) << 4 | 0x61 >> 4) ^ 0xa5,
			0xa5,
			((0x62 & 0x0f) << 4 | 0x62 >> 4) ^ 0xa5,
			0xa5,
		]);
	});

	test("batch payload carries the all headers block", () => {
		const p = batchPayload("select 1");
		expect(p.readUInt32LE(0)).toBe(22);
		expect(p.subarray(22).toString("utf16le")).toBe("select 1");
	});

	test("an error token becomes an exception", () => {
		const message = Buffer.from("boom", "utf16le");
		const body = Buffer.alloc(2 + 4 + 1 + 1 + 2 + message.length + 1 + 1 + 4);
		body.writeUInt16LE(body.length - 2, 0);
		body.writeUInt32LE(208, 2);
		body.writeUInt16LE(4, 8);
		message.copy(body, 10);
		expect(() => parseResponse(Buffer.concat([Buffer.from([0xaa]), body]))).toThrow(
			"boom (sql server error 208)",
		);
	});
});

describe("sql server incremental sync against a TDS wire server", () => {
	const kind = familyKind("mssql");
	if (!kind) throw new Error("mssql family kind missing");
	let server: Awaited<ReturnType<typeof fakeMssql>>;

	beforeAll(async () => {
		server = await fakeMssql([
			{ id: 1, name: "first" },
			{ id: 2, name: "second" },
		]);
	});

	afterAll(() => server.stop());

	test("full and incremental sync", async () => {
		const config = {
			host: "127.0.0.1",
			port: server.port,
			username: "sa",
			password: "",
			database: "master",
			table: "dbo.family_orders",
			incrementalColumn: "id",
		};
		const resolved = resolveConfig(kind, config);
		await resetState(kind, resolved);
		const connector = createConnector({ name: "mssql orders", kind: "mssql", config });
		if (!connector) throw new Error("connector missing");
		const first = await sync(connector);
		expect(first.rowCount).toBe(2);
		server.insert({ id: 3, name: "third" });
		const second = await sync(connector);
		expect(second.rowCount).toBe(3);
		expect(second.datasetRid).toBe(first.datasetRid);
		expect(await readState(kind, resolved)).toMatchObject({ value: 3 });
		const preview = await previewRows(second.datasetRid, 10);
		expect(preview.rows).toEqual([
			["1", "first"],
			["2", "second"],
			["3", "third"],
		]);
		const persisted = await readState(kind, resolved);
		expect((await sync(connector)).rowCount).toBe(3);
		expect(await readState(kind, resolved)).toEqual(persisted);
		await resetState(kind, resolved);
	});
});

const live = host ? describe : describe.skip;

live("sql server live", () => {
	const config = (extra: Record<string, unknown> = {}) => ({
		host,
		port,
		username: "sa",
		password,
		database: "master",
		...extra,
	});
	const kind = () => {
		const k = familyKind("mssql");
		if (!k) throw new Error("mssql family kind missing");
		return k;
	};
	let admin: TdsConnection;

	beforeAll(async () => {
		process.env.FAMILY_MSSQL_PW = password;
		admin = await TdsConnection.open({ host, port, user: "sa", password });
		await admin.query("drop table if exists dbo.family_orders");
		await admin.query("drop table if exists dbo.family_types");
		await admin.query(
			"create table dbo.family_orders (id bigint primary key, name nvarchar(40) not null, total decimal(10,2), shipped bit, placed datetime2)",
		);
		await admin.query(
			"insert into dbo.family_orders values (1, N'first', 12.50, 1, '2026-01-01 10:00:00'), (2, N'second', 20, 0, '2026-01-02 10:00:00')",
		);
		await admin.query(
			"create table dbo.family_types (i int, ti tinyint, si smallint, f float, r real, m money, sm smallmoney, dt datetime, sdt smalldatetime, d date, t time(3), dt2 datetime2(5), dto datetimeoffset, g uniqueidentifier, vc varchar(20), vcm varchar(max), nvm nvarchar(max), vb varbinary(8), x xml, n int)",
		);
		await admin.query(
			"insert into dbo.family_types values (-7, 200, -300, 1.5, 2.5, 12.3456, 1.25, '2026-03-04 05:06:07.123', '2026-03-04 05:06:00', '2026-03-04', '05:06:07.123', '2026-03-04 05:06:07.12345', '2026-03-04 05:06:07 +02:00', '6F9619FF-8B86-D011-B42D-00C04FC964FF', 'plain', replicate(cast('x' as varchar(max)), 9000), N'ünï', 0xDEADBEEF, '<a>1</a>', null)",
		);
	});

	afterAll(async () => {
		await admin.query("drop table if exists dbo.family_orders");
		await admin.query("drop table if exists dbo.family_types");
		admin.close();
	});

	test("tests the connection and rejects a bad password", async () => {
		expect(await kind().test(config())).toBe("connected");
		await expect(kind().test(config({ password: "wrong" }))).rejects.toThrow(
			/Login failed/,
		);
	});

	test("lists tables and infers columns", async () => {
		const tables = await kind().explore(config(), "dbo");
		expect(tables.map((t) => t.path)).toContain("dbo.family_orders");
		const columns = await kind().infer(config(), { table: "dbo.family_orders" });
		expect(columns.map((c) => [c.name, c.type, c.nullable])).toEqual([
			["id", "LONG", false],
			["name", "STRING", false],
			["total", "DOUBLE", true],
			["shipped", "BOOLEAN", true],
			["placed", "TIMESTAMP", true],
		]);
	});

	test("decodes the common column types", async () => {
		const out = await kind().read(config({ table: "dbo.family_types" }), {
			limit: 10,
			cursor: null,
			incremental: false,
		});
		const row = out.rows[0];
		expect(row.i).toBe(-7);
		expect(row.ti).toBe(200);
		expect(row.si).toBe(-300);
		expect(row.f).toBe(1.5);
		expect(row.r).toBe(2.5);
		expect(row.m).toBe(12.3456);
		expect(row.sm).toBe(1.25);
		expect(row.dt).toBe("2026-03-04 05:06:07.123");
		expect(row.sdt).toBe("2026-03-04 05:06:00");
		expect(row.d).toBe("2026-03-04");
		expect(row.t).toBe("05:06:07.123");
		expect(row.dt2).toBe("2026-03-04 05:06:07.123");
		expect(row.dto).toBe("2026-03-04 03:06:07");
		expect(row.g).toBe("6F9619FF-8B86-D011-B42D-00C04FC964FF");
		expect(row.vc).toBe("plain");
		expect((row.vcm as string).length).toBe(9000);
		expect(row.nvm).toBe("ünï");
		expect(row.vb).toBe("deadbeef");
		expect(row.x).toBe("<a>1</a>");
		expect(row.n).toBeNull();
	});

	test("full and incremental sync against a provisioned server", async () => {
		const cfg = { table: "dbo.family_orders", incrementalColumn: "id" };
		await resetState(kind(), config(cfg));
		const connector = createConnector({
			name: "mssql orders",
			kind: "mssql",
			config: config({ ...cfg, password: "env:FAMILY_MSSQL_PW" }),
		});
		if (!connector) throw new Error("connector missing");
		expect((await sync(connector)).rowCount).toBe(2);
		await admin.query(
			"insert into dbo.family_orders values (3, N'third', 5, 1, '2026-01-03 10:00:00')",
		);
		expect((await sync(connector)).rowCount).toBe(3);
		await resetState(kind(), config(cfg));
	});

	test("custom query is a single select and errors surface", async () => {
		await expect(
			kind().read(config({ query: "select 1; drop table x" }), {
				limit: 5,
				cursor: null,
				incremental: false,
			}),
		).rejects.toThrow("single statement");
		await expect(
			kind().read(config({ query: "select * from dbo.missing_table" }), {
				limit: 5,
				cursor: null,
				incremental: false,
			}),
		).rejects.toThrow(/Invalid object name/);
		const out = await kind().read(
			config({ query: "select name from dbo.family_orders where id = 2" }),
			{ limit: 5, cursor: null, incremental: false },
		);
		expect(out.rows).toEqual([{ name: "second" }]);
	});
});

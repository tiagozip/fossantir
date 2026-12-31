import { beforeAll, describe, expect, test } from "bun:test";
import { familyKind } from "../lib/family/core";
import "../lib/family/kinds";
import { decodeValue } from "../lib/family/cql";

const kind = () => {
	const k = familyKind("cassandra");
	if (!k) throw new Error("cassandra family kind missing");
	return k;
};

describe("cql value decoding", () => {
	test("numbers, text, booleans and dates", () => {
		expect(decodeValue({ id: 0x09 }, Buffer.from([0xff, 0xff, 0xff, 0xfe]))).toBe(-2);
		expect(decodeValue({ id: 0x02 }, Buffer.from("0000000000000064", "hex"))).toBe(100);
		expect(decodeValue({ id: 0x0d }, Buffer.from("héllo"))).toBe("héllo");
		expect(decodeValue({ id: 0x04 }, Buffer.from([1]))).toBe(true);
		expect(decodeValue({ id: 0x11 }, Buffer.from("80000000", "hex"))).toBe("1970-01-01");
		expect(decodeValue({ id: 0x11 }, Buffer.from("80004e79", "hex"))).toBe("2025-01-01");
		expect(decodeValue({ id: 0x0b }, Buffer.from("0000019b8c3a7c00", "hex"))).toBeInstanceOf(Date);
		expect(decodeValue({ id: 0x09 }, null)).toBeNull();
	});

	test("varint, decimal and uuid", () => {
		expect(decodeValue({ id: 0x0e }, Buffer.from([0xff]))).toBe(-1);
		expect(decodeValue({ id: 0x0e }, Buffer.from([0x01, 0x00]))).toBe(256);
		expect(decodeValue({ id: 0x06 }, Buffer.from("00000002" + "04d2", "hex"))).toBe(12.34);
		expect(decodeValue({ id: 0x0c }, Buffer.from("123e4567e89b12d3a456426614174000", "hex"))).toBe(
			"123e4567-e89b-12d3-a456-426614174000",
		);
	});

	test("collections become json text", () => {
		const list = Buffer.concat([
			Buffer.from("00000002", "hex"),
			Buffer.from("00000001", "hex"),
			Buffer.from("a"),
			Buffer.from("00000001", "hex"),
			Buffer.from("b"),
		]);
		expect(decodeValue({ id: 0x20, item: { id: 0x0d } }, list)).toBe('["a","b"]');
	});
});

const port = process.env.FOSSANTIR_TEST_CASSANDRA_PORT;
const container = process.env.FOSSANTIR_TEST_CASSANDRA_CONTAINER ?? "";
const live = port ? describe : describe.skip;

live("cassandra against a real node", () => {
	const config = (extra: Record<string, unknown> = {}) => ({
		host: "127.0.0.1",
		port: Number(port),
		keyspace: "family_ks",
		...extra,
	});

	beforeAll(async () => {
		const script = [
			"drop keyspace if exists family_ks;",
			"create keyspace family_ks with replication = {'class':'SimpleStrategy','replication_factor':1};",
			"create table family_ks.orders (id bigint primary key, name text, total double, shipped boolean, placed timestamp, tags set<text>, attrs map<text,int>, d date, price decimal);",
			"insert into family_ks.orders (id, name, total, shipped, placed, tags, attrs, d, price) values (1, 'ada', 1.5, true, '2026-03-04 05:06:07+0000', {'x','y'}, {'a':1}, '2026-03-04', 12.34);",
			"insert into family_ks.orders (id, name) values (2, 'bo');",
		];
		for (let i = 3; i < 2503; i++)
			script.push(`insert into family_ks.orders (id, name) values (${i}, 'n${i}');`);
		await Bun.write("/private/tmp/claude-501/cass-seed.cql", script.join("\n"));
		const copy = Bun.spawn(["docker", "cp", "/private/tmp/claude-501/cass-seed.cql", `${container}:/seed.cql`]);
		await copy.exited;
		const run = Bun.spawn(["docker", "exec", container, "cqlsh", "-f", "/seed.cql"], {
			stdout: "ignore",
			stderr: "pipe",
		});
		await run.exited;
	}, 120000);

	test("tests the connection and lists keyspaces and tables", async () => {
		expect(await kind().test(config())).toBe("connected");
		const keyspaces = await kind().explore(config({ keyspace: "" }), "");
		expect(keyspaces.map((k) => k.name)).toContain("family_ks");
		const tables = await kind().explore(config(), "family_ks");
		expect(tables.map((t) => t.path)).toEqual(["family_ks.orders"]);
	});

	test("infers columns with partition key first", async () => {
		const columns = await kind().infer(config(), { table: "family_ks.orders" });
		expect(columns[0]).toMatchObject({ name: "id", type: "LONG", nullable: false });
		const byName = Object.fromEntries(columns.map((c) => [c.name, c.type]));
		expect(byName).toMatchObject({
			name: "STRING",
			total: "DOUBLE",
			shipped: "BOOLEAN",
			placed: "TIMESTAMP",
			d: "DATE",
			price: "DOUBLE",
		});
	});

	test("reads typed values including collections", async () => {
		const out = await kind().read(config({ table: "family_ks.orders" }), {
			limit: 10000,
			cursor: null,
			incremental: false,
		});
		const row = out.rows.find((r) => r.id === 1);
		expect(row).toMatchObject({
			name: "ada",
			total: 1.5,
			shipped: true,
			placed: "2026-03-04 05:06:07",
			d: "2026-03-04",
			price: 12.34,
		});
		expect(JSON.parse(String(row?.tags))).toEqual(["x", "y"]);
		expect(JSON.parse(String(row?.attrs))).toEqual({ a: 1 });
		expect(out.rows.find((r) => r.id === 2)?.total).toBeNull();
	});

	test("pages through more rows than one page", async () => {
		const out = await kind().read(config({ table: "family_ks.orders" }), {
			limit: 10000,
			cursor: null,
			incremental: false,
		});
		expect(out.rows).toHaveLength(2502);
		const limited = await kind().read(config({ table: "family_ks.orders" }), {
			limit: 1200,
			cursor: null,
			incremental: false,
		});
		expect(limited.rows).toHaveLength(1200);
	});

	test("an unknown table is reported", async () => {
		await expect(
			kind().read(config({ table: "family_ks.nope" }), {
				limit: 5,
				cursor: null,
				incremental: false,
			}),
		).rejects.toThrow("table not found");
	});
});

test("cassandra does not advertise custom queries or incremental reads", () => {
	const keys = kind().configFields.map((f) => f.key);
	expect(keys).not.toContain("query");
	expect(keys).not.toContain("incrementalColumn");
});

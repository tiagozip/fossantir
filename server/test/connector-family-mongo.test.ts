import { afterAll, describe, expect, test } from "bun:test";
import { type BsonValue, Decimal128, decode, encode, Int64, ObjectId } from "../lib/family/bson";
import { fakeMongo } from "./family-mongo-fake";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

await import("../lib/family/kinds");
const { familyKind, readState, resolveConfig, resetState } = await import("../lib/family/core");
const { previewRows } = await import("../lib/dataset-rows");
const { scramSha256 } = await import("../lib/family/mongo");
const { createConnector, sync } = await import("../lib/connectors");
const { schemaOf } = await import("../lib/store");

const kind = () => {
	const k = familyKind("mongodb");
	if (!k) throw new Error("missing mongodb");
	return k;
};

type Doc = { [key: string]: BsonValue };
const oid = (n: number) => new ObjectId(n.toString(16).padStart(24, "0"));
const decimal = (() => {
	const bytes = new Uint8Array(16);
	const view = new DataView(bytes.buffer);
	view.setBigUint64(0, 12345n, true);
	view.setBigUint64(8, BigInt(6174) << 49n, true);
	return new Decimal128(bytes);
})();

const people = (): Doc[] => [
	{ _id: oid(1), name: "ada", age: 36, score: 9.5, address: { city: "london", geo: { lat: 51.5 } }, tags: ["a", "b"], created: new Date("2026-01-01T10:00:00Z"), big: new Int64(9007199254740993n), price: decimal },
	{ _id: oid(2), name: "grace", age: 85, score: 7, address: { city: "nyc" }, tags: [], created: new Date("2026-01-02T10:00:00Z") },
	{ _id: oid(3), name: "linus", age: 54, score: 8.25, created: new Date("2026-01-03T10:00:00Z") },
];

test("bson encodes and decodes the published examples", () => {
	expect(encode({ hello: "world" }).toString("hex")).toBe("160000000268656c6c6f0006000000776f726c640000");
	expect(encode({ BSON: ["awesome", 5.05, 1986] }).toString("hex")).toBe(
		"3100000004425" + "34f4e0026000000023000080000006177" + "65736f6d65000131003333333333331440103200c20700000000",
	);
});

test("bson round trips every supported type", () => {
	const doc: Doc = {
		s: "héllo",
		i: 5,
		neg: -7,
		d: 1.5,
		b: true,
		n: null,
		date: new Date("2026-05-01T00:00:00Z"),
		oid: oid(255),
		long: new Int64(9007199254740993n),
		nested: { a: [1, "x", { y: false }] },
		bin: new Uint8Array([1, 2, 3]),
	};
	const back = decode(encode(doc));
	expect(back.s).toBe("héllo");
	expect(back.i).toBe(5);
	expect(back.neg).toBe(-7);
	expect(back.date).toEqual(new Date("2026-05-01T00:00:00Z"));
	expect((back.oid as ObjectId).hex).toBe(oid(255).hex);
	expect((back.long as Int64).value).toBe(9007199254740993n);
	expect(back.nested).toEqual({ a: [1, "x", { y: false }] });
	expect(Buffer.from(back.bin as Uint8Array).toString("hex")).toBe("010203");
	expect(() => decode(Buffer.from([5, 0, 0, 0]))).toThrow();
	expect(decimal.toString()).toBe("123.45");
});

test("scram sha256 matches the rfc 7677 example", () => {
	const out = scramSha256({
		username: "user",
		password: "pencil",
		clientNonce: "rOprNGfwEbeRWgbNEkqO",
		serverFirst: "r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096",
	});
	expect(out.clientFinal).toBe(
		"c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,p=dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=",
	);
	expect(out.serverSignature).toBe("6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=");
});

describe("mongodb against a scram protected wire server", () => {
	const collections = new Map<string, Doc[]>([["people", people()], ["empty", []]]);
	const server = fakeMongo(collections, { user: "app", password: "s3cr3t-pw" });
	afterAll(() => server.stop());
	process.env.FAMILY_MONGO_PW = "s3cr3t-pw";
	const base = () => ({
		host: "127.0.0.1",
		port: server.port,
		database: "shop",
		username: "app",
		password: "env:FAMILY_MONGO_PW",
	});
	const read = (extra: Record<string, unknown> = {}, input = { limit: 100, cursor: null as unknown, incremental: false }) =>
		kind().read(resolveConfig(kind(), { ...base(), ...extra }), input);

	test("authenticates and lists collections", async () => {
		expect(await kind().test(resolveConfig(kind(), base()))).toBe("connected");
		const entries = await kind().explore(resolveConfig(kind(), base()), "");
		expect(entries.map((e) => [e.name, e.kind])).toEqual([["empty", "collection"], ["people", "collection"]]);
	});

	test("rejects a wrong password and unauthenticated use", async () => {
		await expect(kind().test({ ...resolveConfig(kind(), base()), password: "nope-nope" })).rejects.toThrow("AuthenticationFailed");
		await expect(kind().test({ host: "127.0.0.1", port: server.port, database: "shop" })).rejects.toThrow("Unauthorized");
	});

	test("flattens documents into rows with converted types", async () => {
		const out = await read({ collection: "people" });
		expect(out.rows[0]).toEqual({
			_id: oid(1).hex,
			name: "ada",
			age: 36,
			score: 9.5,
			address_city: "london",
			address_geo_lat: 51.5,
			tags: '["a","b"]',
			created: "2026-01-01 10:00:00",
			big: "9007199254740993",
			price: 123.45,
		});
		expect(out.rows[2].address_city).toBeUndefined();
	});

	test("infer samples documents and maps bson types", async () => {
		const columns = await kind().infer(resolveConfig(kind(), base()), { collection: "people" });
		const types = Object.fromEntries(columns.map((c) => [c.name, [c.type, c.nullable]]));
		expect(types._id).toEqual(["STRING", false]);
		expect(types.age).toEqual(["LONG", false]);
		expect(types.score).toEqual(["DOUBLE", false]);
		expect(types.created).toEqual(["TIMESTAMP", false]);
		expect(types.address_city).toEqual(["STRING", true]);
	});

	test("filters with extended json and blocks server side javascript", async () => {
		const out = await read({ collection: "people", filter: { age: { $gt: 40 } } });
		expect(out.rows.map((r) => r.name)).toEqual(["grace", "linus"]);
		const byDate = await read({ collection: "people", filter: JSON.stringify({ created: { $gt: { $date: "2026-01-01T12:00:00Z" } } }) });
		expect(byDate.rows).toHaveLength(2);
		await expect(read({ collection: "people", filter: { $where: "sleep(1000)" } })).rejects.toThrow("not allowed");
		await expect(read({ collection: "people", filter: "{bad" })).rejects.toThrow("valid json");
	});

	test("pages through cursors with getMore up to the row limit", async () => {
		const many = Array.from({ length: 2500 }, (_, i) => ({ _id: oid(100 + i), n: i }));
		collections.set("many", many);
		const out = await read({ collection: "many" }, { limit: 2200, cursor: null, incremental: false });
		expect(out.rows).toHaveLength(2200);
		expect(server.commands).toContain("getMore");
		expect(out.rows[2199].n).toBe(2199);
	});

	test("incremental sync keeps an _id watermark and appends new documents", async () => {
		const cfg = { ...base(), collection: "people", incrementalColumn: "_id" };
		await resetState(kind(), resolveConfig(kind(), cfg));
		const connector = createConnector({ name: "mongo people", kind: "mongodb" as never, config: cfg });
		if (!connector) throw new Error("missing");
		const first = await sync(connector);
		expect(first.rowCount).toBe(3);
		expect(schemaOf(first.datasetRid)?.fields.find((f) => f.name === "age")?.type).toBe("LONG");
		expect(schemaOf(first.datasetRid)?.fields.find((f) => f.name === "_id")?.type).toBe("STRING");
		expect((await sync(connector)).rowCount).toBe(3);
		collections.get("people")?.push({ _id: oid(4), name: "ken", age: 80, score: 1, created: new Date("2026-01-04T00:00:00Z") });
		const second = await sync(connector);
		expect(second.rowCount).toBe(4);
		expect(second.datasetRid).toBe(first.datasetRid);
		const persisted = await readState(kind(), resolveConfig(kind(), cfg));
		expect(persisted).toMatchObject({ value: { $oid: oid(4).hex } });
		const preview = await previewRows(second.datasetRid, 10);
		const idIndex = preview.columns.indexOf("_id");
		expect(preview.rows.map((row) => row[idIndex])).toEqual([1, 2, 3, 4].map((n) => oid(n).hex));
		expect((await sync(connector)).rowCount).toBe(4);
		expect(await readState(kind(), resolveConfig(kind(), cfg))).toEqual(persisted);
		await resetState(kind(), resolveConfig(kind(), cfg));
	});

	test("connection strings work and srv urls are refused", async () => {
		process.env.FAMILY_MONGO_URI = `mongodb://app:s3cr3t-pw@127.0.0.1:${server.port}/shop?authSource=shop`;
		expect(await kind().test(resolveConfig(kind(), { connectionString: "env:FAMILY_MONGO_URI" }))).toBe("connected");
		await expect(kind().test({ connectionString: "mongodb+srv://x.example.net/db" })).rejects.toThrow("srv");
	});
});

describe("mongodb scram-sha-1", () => {
	const server = fakeMongo(new Map([["c", [{ _id: oid(1), v: 1 }]]]), { user: "legacy", password: "old-pw", mechanism: "sha1" });
	afterAll(() => server.stop());
	test("authenticates with the md5 password digest", async () => {
		const out = await kind().read(
			{ host: "127.0.0.1", port: server.port, database: "d", username: "legacy", password: "old-pw", authMechanism: "SCRAM-SHA-1", collection: "c" },
			{ limit: 10, cursor: null, incremental: false },
		);
		expect(out.rows).toEqual([{ _id: oid(1).hex, v: 1 }]);
	});
});

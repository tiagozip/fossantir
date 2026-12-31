import { afterEach, describe, expect, test } from "bun:test";
import { familyKind } from "../lib/family/core";
import "../lib/family/kinds";
import { dnsResolver } from "../lib/family/mongo";
import { fakeMongo } from "./family-mongo-fake";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const kind = () => {
	const k = familyKind("mongodb");
	if (!k) throw new Error("mongodb family kind missing");
	return k;
};

const original = { ...dnsResolver };
afterEach(() => {
	Object.assign(dnsResolver, original);
});

const port = process.env.FOSSANTIR_TEST_MONGO_TLS_PORT;
const live = port ? describe : describe.skip;

live("mongodb over tls against a real server", () => {
	const base = (extra: Record<string, unknown> = {}) => ({
		host: "127.0.0.1",
		port: Number(port),
		database: "app",
		collection: "orders",
		tls: true,
		verifyCertificate: false,
		...extra,
	});

	test("connects, lists and reads over tls", async () => {
		expect(await kind().test(base())).toBe("connected");
		const entries = await kind().explore(base(), "");
		expect(entries.map((e) => e.name)).toContain("orders");
		const out = await kind().read(base(), {
			limit: 10,
			cursor: null,
			incremental: false,
		});
		expect(out.rows.map((r) => r.name)).toEqual(["a", "b"]);
	});

	test("refuses an untrusted certificate when verification is on", async () => {
		await expect(
			kind().test(base({ verifyCertificate: true })),
		).rejects.toThrow();
	});

	test("rejects a plain connection to a tls only server", async () => {
		await expect(
			kind().test(base({ tls: false, timeoutMs: 1500 })),
		).rejects.toThrow();
	});

	test("a srv url resolves to the live server and defaults to tls", async () => {
		dnsResolver.srv = async () => [
			{ name: "localhost", port: Number(port), priority: 0, weight: 1 },
		];
		dnsResolver.txt = async () => [["authSource=admin"]];
		const out = await kind().read(
			{
				connectionString: "mongodb+srv://cluster.localhost/app",
				collection: "orders",
				verifyCertificate: false,
			},
			{ limit: 10, cursor: null, incremental: false },
		);
		expect(out.rows.length).toBe(2);
	});
});

describe("mongodb+srv resolution", () => {
	test("rejects a target outside the url domain", async () => {
		dnsResolver.srv = async () => [
			{ name: "evil.other.test", port: 27017, priority: 0, weight: 1 },
		];
		dnsResolver.txt = async () => [];
		await expect(
			kind().test({ connectionString: "mongodb+srv://c.example.test/app" }),
		).rejects.toThrow("outside the url domain");
	});

	test("rejects txt options that are not on the allowed list", async () => {
		dnsResolver.srv = async () => [
			{ name: "h.example.test", port: 27017, priority: 0, weight: 1 },
		];
		dnsResolver.txt = async () => [["tlsInsecure=true"]];
		await expect(
			kind().test({ connectionString: "mongodb+srv://c.example.test/app" }),
		).rejects.toThrow("not allowed");
	});

	test("fails when there are no srv records", async () => {
		dnsResolver.srv = async () => [];
		await expect(
			kind().test({ connectionString: "mongodb+srv://c.example.test/app" }),
		).rejects.toThrow("no srv records");
	});

	test("a ports in a srv url are refused", async () => {
		await expect(
			kind().test({ connectionString: "mongodb+srv://c.example.test:27017/app" }),
		).rejects.toThrow("cannot have a port");
	});

	test("the first target by priority is used", async () => {
		const server = fakeMongo(new Map([["orders", [{ n: 1 }]]]));
		dnsResolver.srv = async () => [
			{ name: "localhost", port: 1, priority: 10, weight: 1 },
			{ name: "localhost", port: server.port, priority: 0, weight: 1 },
		];
		dnsResolver.txt = async () => [];
		try {
			const out = await kind().read(
				{
					connectionString: "mongodb+srv://c.localhost/app?tls=false",
					collection: "orders",
				},
				{ limit: 10, cursor: null, incremental: false },
			);
			expect(out.rows.length).toBe(1);
		} finally {
			server.stop();
		}
	});
});

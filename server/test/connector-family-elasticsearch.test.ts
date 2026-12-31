import { beforeAll, describe, expect, test } from "bun:test";
import { createConnector, sync } from "../lib/connectors";
import { familyKind, resetState } from "../lib/family/core";
import "../lib/family/kinds";

const url = process.env.FOSSANTIR_TEST_OPENSEARCH_URL;

const kindOf = (id: string) => {
	const k = familyKind(id);
	if (!k) throw new Error(`${id} family kind missing`);
	return k;
};

const live = url ? describe : describe.skip;

live("opensearch live", () => {
	const config = (extra: Record<string, unknown> = {}) => ({
		url,
		index: "family-orders",
		...extra,
	});
	const kind = () => kindOf("opensearch");

	beforeAll(async () => {
		await fetch(`${url}/family-orders`, { method: "DELETE" });
		await fetch(`${url}/family-orders`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				mappings: {
					properties: {
						seq: { type: "long" },
						name: { type: "keyword" },
						total: { type: "double" },
						shipped: { type: "boolean" },
						placed: { type: "date" },
						customer: { properties: { city: { type: "keyword" } } },
					},
				},
			}),
		});
		const lines = Array.from({ length: 1500 }, (_, i) =>
			[
				JSON.stringify({ index: { _index: "family-orders", _id: String(i + 1) } }),
				JSON.stringify({
					seq: i + 1,
					name: `order ${i + 1}`,
					total: (i + 1) / 2,
					shipped: i % 2 === 0,
					placed: "2026-01-01T10:00:00Z",
					customer: { city: i % 2 ? "oslo" : "rome" },
				}),
			].join("\n"),
		);
		const res = await fetch(`${url}/_bulk?refresh=true`, {
			method: "POST",
			headers: { "content-type": "application/x-ndjson" },
			body: `${lines.join("\n")}\n`,
		});
		expect(res.status).toBe(200);
	});

	test("tests the connection and lists indices", async () => {
		expect(await kind().test(config())).toBe("connected");
		const entries = await kind().explore(config(), "");
		expect(entries.map((e) => e.name)).toContain("family-orders");
	});

	test("infers columns from the mapping including nested objects", async () => {
		const columns = await kind().infer(config(), { table: "family-orders" });
		const byName = Object.fromEntries(columns.map((c) => [c.name, c.type]));
		expect(byName).toMatchObject({
			_id: "STRING",
			seq: "LONG",
			name: "STRING",
			total: "DOUBLE",
			shipped: "BOOLEAN",
			placed: "TIMESTAMP",
			customer_city: "STRING",
		});
	});

	test("reads more documents than one page with scroll", async () => {
		const out = await kind().read(config(), {
			limit: 5000,
			cursor: null,
			incremental: false,
		});
		expect(out.rows).toHaveLength(1500);
		expect(out.rows[0]).toHaveProperty("customer_city");
	});

	test("a query narrows the documents and scripts are refused", async () => {
		const out = await kind().read(
			config({ query: { term: { "customer.city": "oslo" } } }),
			{ limit: 5000, cursor: null, incremental: false },
		);
		expect(out.rows).toHaveLength(750);
		await expect(
			kind().read(
				config({ query: { script_score: { script: { source: "1" } } } }),
				{ limit: 5, cursor: null, incremental: false },
			),
		).rejects.toThrow("not allowed");
	});

	test("incremental sync reads only newer documents", async () => {
		const cfg = config({ incrementalColumn: "seq" });
		await resetState(kind(), cfg);
		const connector = createConnector({
			name: "os orders",
			kind: "opensearch",
			config: cfg,
		});
		if (!connector) throw new Error("connector missing");
		expect((await sync(connector)).rowCount).toBe(1500);
		await fetch(`${url}/family-orders/_doc/9999?refresh=true`, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ seq: 9999, name: "late", customer: { city: "x" } }),
		});
		expect((await sync(connector)).rowCount).toBe(1501);
		await resetState(kind(), cfg);
	});

	test("an unknown index surfaces the server reason", async () => {
		await expect(
			kind().read(config({ index: "nope-missing" }), {
				limit: 5,
				cursor: null,
				incremental: false,
			}),
		).rejects.toThrow(/http 404/);
	});
});

describe("elasticsearch input checks", () => {
	test("index names with a path separator are refused", async () => {
		await expect(
			kindOf("elasticsearch").read(
				{ url: "http://127.0.0.1:1", index: "../_cluster/settings" },
				{ limit: 5, cursor: null, incremental: false },
			),
		).rejects.toThrow("not allowed");
	});

	test("a non http url is refused", async () => {
		await expect(
			kindOf("elasticsearch").test({ url: "file:///etc/passwd" }),
		).rejects.toThrow("http or https");
	});
});

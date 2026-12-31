import { describe, expect, test } from "bun:test";
import { familyKind, resetState } from "../lib/family/core";
import "../lib/family/kinds";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const kindOf = (id: string) => {
	const k = familyKind(id);
	if (!k) throw new Error(`${id} family kind missing`);
	return k;
};

const trinoUrl = process.env.FOSSANTIR_TEST_TRINO_URL;
const live = trinoUrl ? describe : describe.skip;

live("trino live", () => {
	const config = (extra: Record<string, unknown> = {}) => ({
		url: trinoUrl,
		catalog: "tpch",
		schema: "tiny",
		...extra,
	});
	const kind = () => kindOf("trino");

	test("tests the connection, lists schemas and tables", async () => {
		expect(await kind().test(config())).toBe("connected");
		const schemas = await kind().explore(config({ schema: "" }), "");
		expect(schemas.map((s) => s.name)).toContain("tiny");
		const tables = await kind().explore(config(), "tiny");
		expect(tables.map((t) => t.path)).toContain("tiny.nation");
	});

	test("infers columns", async () => {
		const columns = await kind().infer(config(), { table: "tiny.nation" });
		expect(columns.map((c) => [c.name, c.type])).toEqual([
			["nationkey", "LONG"],
			["name", "STRING"],
			["regionkey", "LONG"],
			["comment", "STRING"],
		]);
	});

	test("reads across statement pages", async () => {
		const out = await kind().read(config({ table: "tiny.customer" }), {
			limit: 1500,
			cursor: null,
			incremental: false,
		});
		expect(out.rows).toHaveLength(1500);
	});

	test("incremental reads only rows past the cursor", async () => {
		const cfg = config({ table: "tiny.nation", incrementalColumn: "nationkey" });
		await resetState(kind(), cfg);
		const first = await kind().read(
			{ ...cfg, rowLimit: 10 },
			{ limit: 10, cursor: null, incremental: true },
		);
		expect(first.rows).toHaveLength(10);
		const second = await kind().read(cfg, {
			limit: 100,
			cursor: first.cursor,
			incremental: true,
		});
		expect(second.rows).toHaveLength(25);
	});

	test("errors from the cluster surface", async () => {
		await expect(
			kind().read(config({ query: "select * from tiny.nope" }), {
				limit: 5,
				cursor: null,
				incremental: false,
			}),
		).rejects.toThrow(/does not exist/);
	});
});

describe("trino and presto headers and paging against a fake", () => {
	const seen: Array<{ method: string; path: string; headers: Headers }> = [];
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			seen.push({ method: req.method, path: url.pathname, headers: req.headers });
			if (req.method === "POST")
				return Response.json({
					nextUri: `http://127.0.0.1:${server.port}/v1/statement/executing/q1/1`,
				});
			if (url.pathname.endsWith("/1"))
				return Response.json({
					columns: [{ name: "a", type: "bigint" }],
					data: [[1], [2]],
					nextUri: `http://127.0.0.1:${server.port}/v1/statement/executing/q1/2`,
				});
			if (url.pathname.endsWith("/2"))
				return Response.json({ data: [[3]] });
			return new Response("no", { status: 404 });
		},
	});

	test("follows next uris and sends the presto header family", async () => {
		const out = await kindOf("presto").read(
			{ url: `http://127.0.0.1:${server.port}`, catalog: "c", query: "select a from t" },
			{ limit: 10, cursor: null, incremental: false },
		);
		expect(out.rows).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
		expect(seen[0].headers.get("x-presto-catalog")).toBe("c");
		expect(seen[0].headers.get("x-trino-catalog")).toBeNull();
	});

	test("sends a bearer token when set", async () => {
		seen.length = 0;
		await kindOf("trino").read(
			{
				url: `http://127.0.0.1:${server.port}`,
				catalog: "c",
				token: "tok",
				query: "select a from t",
			},
			{ limit: 10, cursor: null, incremental: false },
		);
		expect(seen[0].headers.get("authorization")).toBe("Bearer tok");
		expect(seen[0].headers.get("x-trino-catalog")).toBe("c");
	});

	test("refuses a next uri on another host", async () => {
		const evil = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			fetch: () => Response.json({ nextUri: "http://169.254.169.254/x" }),
		});
		await expect(
			kindOf("trino").read(
				{ url: `http://127.0.0.1:${evil.port}`, catalog: "c", query: "select 1" },
				{ limit: 10, cursor: null, incremental: false },
			),
		).rejects.toThrow("another host");
		evil.stop(true);
	});
});

describe("databricks against a fake statement api", () => {
	const calls: Array<{ method: string; path: string; body: string }> = [];
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			calls.push({ method: req.method, path: url.pathname, body: await req.text() });
			if (req.headers.get("authorization") !== "Bearer dapi-test")
				return new Response("unauthorized", { status: 401 });
			if (req.method === "POST")
				return Response.json({ statement_id: "s1", status: { state: "PENDING" } });
			if (url.pathname === "/api/2.0/sql/statements/s1") {
				const polls = calls.filter((c) => c.path === url.pathname).length;
				if (polls < 2)
					return Response.json({ statement_id: "s1", status: { state: "RUNNING" } });
				return Response.json({
					statement_id: "s1",
					status: { state: "SUCCEEDED" },
					manifest: {
						schema: {
							columns: [
								{ name: "id", type_name: "BIGINT" },
								{ name: "name", type_name: "STRING" },
								{ name: "ok", type_name: "BOOLEAN" },
							],
						},
					},
					result: {
						data_array: [["1", "a", "true"], ["2", null, "false"]],
						next_chunk_internal_link: "/api/2.0/sql/statements/s1/result/chunks/1",
					},
				});
			}
			if (url.pathname.endsWith("/chunks/1"))
				return Response.json({ data_array: [["3", "c", "true"]] });
			return new Response("no", { status: 404 });
		},
	});

	const config = (extra: Record<string, unknown> = {}) => {
		process.env.FAMILY_DBX_TOKEN = "dapi-test";
		return {
			host: `http://127.0.0.1:${server.port}`,
			warehouseId: "w1",
			token: "dapi-test",
			catalog: "main",
			schema: "s",
			maxPolls: 10,
			...extra,
		};
	};

	test("polls until the statement succeeds and follows result chunks", async () => {
		const out = await kindOf("databricks").read(
			config({ query: "select id, name, ok from t" }),
			{ limit: 10, cursor: null, incremental: false },
		);
		expect(out.rows).toEqual([
			{ id: 1, name: "a", ok: true },
			{ id: 2, name: null, ok: false },
			{ id: 3, name: "c", ok: true },
		]);
		const post = JSON.parse(calls.find((c) => c.method === "POST")?.body ?? "{}");
		expect(post.warehouse_id).toBe("w1");
		expect(post.catalog).toBe("main");
		expect(post.statement).toContain("limit 10");
	});

	test("a rejected token surfaces the http status", async () => {
		await expect(
			kindOf("databricks").test(config({ token: "nope" })),
		).rejects.toThrow("http 401");
	});
});

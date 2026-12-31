import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { avroBytes, writeParquet, xlsxBytes } from "./family-fixtures";

const filesDir = mkdtempSync(join(tmpdir(), "fossantir-files-"));
const outside = mkdtempSync(join(tmpdir(), "fossantir-outside-"));
process.env.FOSSANTIR_FILES_DIR = filesDir;
process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

await import("../lib/family/kinds");
const { familyKind, resetState } = await import("../lib/family/core");
const { createConnector, sync } = await import("../lib/connectors");
const { previewRows } = await import("../lib/dataset-rows");
const { schemaOf } = await import("../lib/store");
const { default: connectorService } = await import("../services/connectors");

const kind = (id: string) => {
	const k = familyKind(id);
	if (!k) throw new Error(`missing kind ${id}`);
	return k;
};

const read = async (id: string, config: Record<string, unknown>, limit = 1000) =>
	(await kind(id).read(config, { limit, cursor: null, incremental: false })).rows;

mkdirSync(join(filesDir, "in"));
writeFileSync(join(filesDir, "in", "a.csv"), "id,name,score\n1,ada,9.5\n2,\"grace, h\",\n");
writeFileSync(join(filesDir, "in", "b.csv"), "id,name,score\n3,linus,7\n");
writeFileSync(join(filesDir, "in", "t.tsv"), "id\tname\n9\ttab\n");
writeFileSync(join(filesDir, "in", "n.json"), JSON.stringify([{ id: 1, who: { first: "a", last: "b" }, tags: ["x"] }]));
writeFileSync(join(filesDir, "in", "wrapped.json"), JSON.stringify({ data: { items: [{ id: 5 }, { id: 6 }] } }));
writeFileSync(join(filesDir, "in", "l.jsonl"), '{"id":1,"v":"a"}\n\n{"id":2,"v":"b"}\n');
writeFileSync(join(filesDir, "in", "z.csv.gz"), gzipSync("id,name\n1,zip\n"));
writeFileSync(join(filesDir, "README.md"), "not data");
await writeParquet(
	join(filesDir, "in", "p.parquet"),
	"select 1::bigint as id, 'p1' as name, 2.5::double as score, true as ok union all select 2, 'p2', null, false",
);
writeFileSync(
	join(filesDir, "in", "a.avro"),
	avroBytes(
		[
			{ name: "id", type: "long" },
			{ name: "name", type: ["null", "string"] },
			{ name: "score", type: "double" },
			{ name: "ok", type: "boolean" },
			{ name: "at", type: { type: "long", logicalType: "timestamp-millis" } },
			{ name: "tags", type: { type: "array", items: "string" } },
		],
		[
			{ id: 1, name: "av1", score: 1.25, ok: true, at: 1767261600000, tags: ["a", "b"] },
			{ id: 2, name: null, score: 2, ok: false, at: 1767348000000, tags: [] },
		],
	),
);
writeFileSync(
	join(filesDir, "in", "d.avro"),
	avroBytes([{ name: "id", type: "long" }, { name: "s", type: "string" }], [{ id: 7, s: "deflated" }], "deflate"),
);
writeFileSync(
	join(filesDir, "in", "book.xlsx"),
	xlsxBytes({
		People: [
			["id", "name"],
			[1, "xl1"],
			[2, "xl2"],
		],
		Other: [["k"], ["v"]],
	}),
);

afterAll(() => {
	rmSync(filesDir, { recursive: true, force: true });
	rmSync(outside, { recursive: true, force: true });
});

describe("local files formats", () => {
	test("csv with quotes, empty cells and a folder of files", async () => {
		const rows = await read("local-files", { path: "in", pattern: "*.csv" });
		expect(rows).toEqual([
			{ id: "1", name: "ada", score: "9.5" },
			{ id: "2", name: "grace, h", score: null },
			{ id: "3", name: "linus", score: "7" },
		]);
	});

	test("tsv, header false and custom delimiter", async () => {
		expect(await read("local-files", { path: "in/t.tsv" })).toEqual([{ id: "9", name: "tab" }]);
		expect(await read("local-files", { path: "in/t.tsv", header: false })).toEqual([
			{ column_1: "id", column_2: "name" },
			{ column_1: "9", column_2: "tab" },
		]);
		expect(await read("local-files", { path: "in/t.tsv", format: "csv", delimiter: "\t" })).toHaveLength(1);
	});

	test("json flattens nested objects and keeps arrays as json", async () => {
		expect(await read("local-files", { path: "in/n.json" })).toEqual([
			{ id: 1, who_first: "a", who_last: "b", tags: '["x"]' },
		]);
		expect(await read("local-files", { path: "in/wrapped.json", recordPath: "data.items" })).toEqual([
			{ id: 5 },
			{ id: 6 },
		]);
		await expect(
			read("local-files", { path: "in/wrapped.json", recordPath: "nope" }),
		).rejects.toThrow("matched nothing");
	});

	test("jsonl skips blank lines and gzip is unpacked", async () => {
		expect(await read("local-files", { path: "in/l.jsonl" })).toEqual([
			{ id: 1, v: "a" },
			{ id: 2, v: "b" },
		]);
		expect(await read("local-files", { path: "in/z.csv.gz" })).toEqual([{ id: "1", name: "zip" }]);
	});

	test("parquet keeps numbers and booleans", async () => {
		expect(await read("local-files", { path: "in/p.parquet" })).toEqual([
			{ id: 1, name: "p1", score: 2.5, ok: true },
			{ id: 2, name: "p2", score: null, ok: false },
		]);
	});

	test("avro container files, nulls, logical timestamps, deflate", async () => {
		expect(await read("local-files", { path: "in/a.avro" })).toEqual([
			{ id: 1, name: "av1", score: 1.25, ok: true, at: "2026-01-01 10:00:00", tags: '["a","b"]' },
			{ id: 2, name: null, score: 2, ok: false, at: "2026-01-02 10:00:00", tags: "[]" },
		]);
		expect(await read("local-files", { path: "in/d.avro" })).toEqual([{ id: 7, s: "deflated" }]);
		writeFileSync(join(filesDir, "in", "bad.avro"), "nope");
		await expect(read("local-files", { path: "in/bad.avro" })).rejects.toThrow("not an avro");
	});

	test("excel reads the first or a named sheet", async () => {
		expect(await read("local-files", { path: "in/book.xlsx" })).toEqual([
			{ id: 1, name: "xl1" },
			{ id: 2, name: "xl2" },
		]);
		expect(await read("local-files", { path: "in/book.xlsx", sheet: "Other" })).toEqual([{ k: "v" }]);
		await expect(read("local-files", { path: "in/book.xlsx", sheet: "none" })).rejects.toThrow("sheet not found");
	});

	test("explore lists folders and data files, infer samples the first file", async () => {
		const root = await kind("local-files").explore({}, "");
		expect(root.map((e) => [e.path, e.kind])).toEqual([["in", "directory"], ["README.md", "file"]]);
		const inner = await kind("local-files").explore({}, "in");
		expect(inner.map((e) => e.name)).toContain("a.csv");
		const columns = await kind("local-files").infer({}, { path: "in/a.csv" });
		expect(columns.map((c) => [c.name, c.type, c.nullable])).toEqual([
			["id", "LONG", false],
			["name", "STRING", false],
			["score", "DOUBLE", true],
		]);
	});

	test("includePath adds provenance columns and the row limit applies across files", async () => {
		const rows = await read("local-files", { path: "in", pattern: "*.csv", includePath: true }, 2);
		expect(rows).toHaveLength(2);
		expect(rows[0]._path).toBe("in/a.csv");
	});

	test("max files and max file bytes guards", async () => {
		await expect(read("local-files", { path: "in", maxFiles: 2 })).rejects.toThrow("maxFiles");
		await expect(read("local-files", { path: "in/a.csv", maxFileBytes: 5 })).rejects.toThrow("maxFileBytes");
		writeFileSync(join(filesDir, "in", "bomb.csv.gz"), gzipSync("x".repeat(5000)));
		await expect(read("local-files", { path: "in/bomb.csv.gz", maxFileBytes: 1000 })).rejects.toThrow();
	});

	test("paths cannot leave the files directory", async () => {
		writeFileSync(join(outside, "secret.csv"), "a\n1\n");
		symlinkSync(outside, join(filesDir, "escape"));
		await expect(read("local-files", { path: "../secret.csv" })).rejects.toThrow();
		await expect(read("local-files", { path: "escape/secret.csv" })).rejects.toThrow("inside the data directory");
		expect(await read("local-files", { path: "/etc/passwd" }).catch((e) => String(e))).toContain("not found");
		const root = await kind("local-files").explore({}, "");
		expect(root.map((e) => e.name)).not.toContain("escape");
	});

	test("connector routes synchronize local changes into a dataset", async () => {
		const path = "in/route.csv";
		writeFileSync(join(filesDir, path), "id,name\n1,first\n");
		const call = async (route: string, body: unknown) => {
			const url = new URL(`http://localhost${route}`);
			return (await connectorService.handle({ path: route, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => body })) as Response;
		};
		const created = await call("/fossantir/api/connectors", { name: "route files", kind: "local-files", config: { path, incremental: true } });
		expect(created.status).toBe(201);
		const connector = await created.json() as { id: string };
		const route = `/fossantir/api/connectors/${connector.id}/sync`;
		const first = await call(route, {});
		expect(first.status).toBe(200);
		const result = await first.json() as { result: { datasetRid: string; rowCount: number } };
		expect(result.result.rowCount).toBe(1);
		writeFileSync(join(filesDir, path), "id,name\n1,first\n2,second\n");
		const second = await call(route, {});
		expect(second.status).toBe(200);
		expect((await second.json()).result.rowCount).toBe(2);
		expect((await previewRows(result.result.datasetRid, 10)).rows).toHaveLength(2);
		rmSync(join(filesDir, path));
	});

	test("full sync materializes a dataset and incremental sync only rereads changed files", async () => {
		const cfg = { path: "in", pattern: "*.csv", incremental: true };
		await resetState(kind("local-files"), cfg);
		const connector = createConnector({
			name: "local csvs",
			kind: "local-files" as never,
			config: cfg,
		});
		if (!connector) throw new Error("connector missing");
		const first = await sync(connector);
		expect(first.rowCount).toBe(3);
		expect(schemaOf(first.datasetRid)?.fields.map((f) => f.name)).toEqual(["id", "name", "score"]);
		writeFileSync(join(filesDir, "in", "c.csv"), "id,name,score\n4,new,1\n");
		expect((await sync(connector)).rowCount).toBe(4);
		writeFileSync(join(filesDir, "in", "c.csv"), "id,name,score\n4,new,1\n5,newer,2\n");
		const third = await sync(connector);
		expect(third.rowCount).toBe(5);
		rmSync(join(filesDir, "in", "c.csv"));
		expect((await sync(connector)).rowCount).toBe(3);
		const preview = await previewRows(third.datasetRid, 10);
		expect(preview.rows.length).toBeGreaterThan(0);
		await resetState(kind("local-files"), cfg);
	});
});

describe("http files", () => {
	let hits: string[] = [];
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: (req) => {
			const url = new URL(req.url);
			hits.push(`${req.method} ${url.pathname}`);
			if (url.pathname === "/private.csv" && req.headers.get("authorization") !== "Bearer sekret")
				return new Response("no", { status: 401 });
			if (url.pathname === "/redirect.csv")
				return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } });
			if (url.pathname === "/data.csv" || url.pathname === "/private.csv")
				return new Response(req.method === "HEAD" ? null : "id,name\n1,remote\n2,csv\n", {
					headers: { "last-modified": "Wed, 01 Jan 2026 00:00:00 GMT", "content-length": "22", "content-type": "text/csv" },
				});
			if (url.pathname === "/data.json") return Response.json([{ id: 1 }]);
			return new Response("missing", { status: 404 });
		},
	});
	const base = `http://127.0.0.1:${server.port}`;
	afterAll(() => server.stop(true));

	test("downloads csv and json files", async () => {
		hits = [];
		expect(await read("http-files", { urls: `${base}/data.csv\n${base}/data.json` })).toEqual([
			{ id: "1", name: "remote" },
			{ id: "2", name: "csv" },
			{ id: 1 },
		]);
	});

	test("bearer tokens are sent and secrets must be references", async () => {
		expect(await read("http-files", { urls: [`${base}/private.csv`], token: "sekret" })).toHaveLength(2);
		await expect(read("http-files", { urls: `${base}/private.csv` })).rejects.toThrow("401");
		const { resolveConfig } = await import("../lib/family/core");
		expect(() => resolveConfig(kind("http-files"), { urls: base, token: "plain" })).toThrow(
			"secret reference",
		);
	});

	test("does not follow redirects and refuses non http urls", async () => {
		await expect(read("http-files", { urls: `${base}/redirect.csv` })).rejects.toThrow();
		await expect(read("http-files", { urls: "file:///etc/passwd" })).rejects.toThrow("only http");
	});

	test("blocks private targets unless allowed", async () => {
		process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "";
		try {
			await expect(read("http-files", { urls: `${base}/data.csv` })).rejects.toThrow("private network");
		} finally {
			process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
		}
	});

	test("test, explore and conditional incremental sync", async () => {
		expect(await kind("http-files").test({ urls: `${base}/data.csv` })).toBe("reachable");
		const entries = await kind("http-files").explore({ urls: `${base}/data.csv` }, "");
		expect(entries[0]).toMatchObject({ kind: "file", size: 22 });
		const cfg = { urls: `${base}/data.csv`, incremental: true };
		const first = await kind("http-files").read(cfg, { limit: 100, cursor: null, incremental: true });
		hits = [];
		const second = await kind("http-files").read(cfg, { limit: 100, cursor: first.cursor, incremental: true });
		expect(second.rows).toEqual(first.rows);
		expect(hits.filter((h) => h.startsWith("GET"))).toEqual([]);
	});
});

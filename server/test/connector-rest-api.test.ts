import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import {
	assertPublicTarget,
	flatten,
	forgetIncremental,
	schemaPreview,
	testConnection,
} from "../lib/connector-rest";
import { type ConnectorKindId, getKind } from "../lib/connectors";
import { previewRows } from "../lib/dataset-rows";
import { schemaOf } from "../lib/store";
import connectors from "../services/connectors";
import { restConnectorTools } from "../services/connector-kind-rest";
import type { Ctx } from "../router";

const kind = "rest-api" as ConnectorKindId;
const records = Array.from({ length: 7 }, (_, i) => ({
	id: i + 1,
	name: `item${i + 1}`,
	updated: 100 + i,
	owner: { name: `owner${i + 1}`, geo: { city: "c" } },
}));

let server: ReturnType<typeof Bun.serve>;
let base = "";
let hits: string[] = [];
let throttled = false;

const call = (
	svc: { handle: (ctx: Ctx) => unknown },
	path: string,
	method: string,
	body?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	return svc.handle({
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	}) as Promise<Response>;
};

const create = async (name: string, config: Record<string, unknown>) => {
	const res = await call(connectors, "/fossantir/api/connectors", "POST", {
		name,
		kind,
		config,
	});
	expect(res.status).toBe(201);
	return (await res.json()).id as string;
};

const runSync = async (id: string) => {
	const res = await call(
		connectors,
		`/fossantir/api/connectors/${id}/sync`,
		"POST",
	);
	return { status: res.status, body: await res.json() };
};

beforeAll(() => {
	process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	process.env.REST_TEST_TOKEN = "s3cret";
	server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: (req) => {
			const url = new URL(req.url);
			hits.push(`${url.pathname}${url.search}`);
			if (url.pathname === "/open") return Response.json({ data: records });
			if (url.pathname === "/boom") return new Response("no", { status: 500 });
			if (url.pathname === "/slow") {
				return new Promise<Response>((resolve) =>
					setTimeout(() => resolve(Response.json({})), 500),
				);
			}
			if (url.pathname === "/redirect")
				return new Response(null, {
					status: 302,
					headers: { location: "/open" },
				});
			if (url.pathname === "/keyed") {
				const key =
					req.headers.get("x-api-key") ?? url.searchParams.get("api_key");
				if (key !== "s3cret") return new Response("no", { status: 401 });
				return Response.json({ data: records.slice(0, 2) });
			}
			if (url.pathname === "/basic") {
				const expected = `Basic ${Buffer.from("bob:s3cret").toString("base64")}`;
				if (req.headers.get("authorization") !== expected)
					return new Response("no", { status: 401 });
				return Response.json({ data: records.slice(0, 1) });
			}
			if (req.headers.get("authorization") !== "Bearer s3cret")
				return new Response("no", { status: 401 });
			if (url.pathname === "/paged") {
				if (!throttled) {
					throttled = true;
					return new Response("slow down", {
						status: 429,
						headers: { "retry-after": "0" },
					});
				}
				const page = Number(url.searchParams.get("page") ?? 1);
				const limit = Number(url.searchParams.get("limit") ?? 3);
				return Response.json({
					data: records.slice((page - 1) * limit, page * limit),
				});
			}
			if (url.pathname === "/offset") {
				const offset = Number(url.searchParams.get("offset") ?? 0);
				const limit = Number(url.searchParams.get("limit") ?? 3);
				return Response.json({ items: records.slice(offset, offset + limit) });
			}
			if (url.pathname === "/cursor") {
				const start = Number(url.searchParams.get("cursor") ?? 0);
				const end = start + 3;
				return Response.json({
					data: records.slice(start, end),
					meta: { next: end < records.length ? String(end) : null },
				});
			}
			if (url.pathname === "/link") {
				const page = Number(url.searchParams.get("p") ?? 1);
				const headers = new Headers();
				if (page < 3) headers.set("link", `</link?p=${page + 1}>; rel="next"`);
				return Response.json(
					{ data: records.slice((page - 1) * 3, page * 3) },
					{ headers },
				);
			}
			if (url.pathname === "/since") {
				const since = Number(url.searchParams.get("since") ?? 0);
				return Response.json({ data: records.filter((r) => r.updated > since) });
			}
			return new Response("missing", { status: 404 });
		},
	});
	base = `http://127.0.0.1:${server.port}`;
});

beforeEach(() => {
	hits = [];
	throttled = false;
	forgetIncremental();
});

afterAll(() => {
	server.stop(true);
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
});

test("registers the rest-api kind and lists it", async () => {
	expect(getKind("rest-api")?.name).toBe("REST API");
	const res = await call(connectors, "/fossantir/api/connectors/kinds", "GET");
	const ids = ((await res.json()) as Array<{ id: string }>).map((k) => k.id);
	expect(ids).toContain("rest-api");
});

test("syncs 3 pages with a 429 and bearer auth through the connector routes", async () => {
	const id = await create("paged", {
		url: `${base}/paged`,
		authType: "bearer",
		authSecret: "env:REST_TEST_TOKEN",
		recordPath: "data",
		backoffMs: 1,
		pagination: { type: "page", limitParam: "limit", limit: 3 },
	});
	const { status, body } = await runSync(id);
	expect(status).toBe(200);
	expect(body.result.rowCount).toBe(7);
	expect(hits.filter((h) => h.startsWith("/paged")).length).toBe(4);
	const rid = body.result.datasetRid as string;
	expect(schemaOf(rid)?.fields.map((f) => f.name)).toEqual([
		"id",
		"name",
		"updated",
		"owner_name",
		"owner_geo_city",
	]);
	const preview = await previewRows(rid, 20);
	expect(preview.rows.length).toBe(7);
	expect(preview.rows[0]).toEqual(["1", "item1", "100", "owner1", "c"]);
	expect(preview.rows[6][1]).toBe("item7");
});

test("rejects a literal bearer token as a non-secret reference", async () => {
	const res = await call(connectors, "/fossantir/api/connectors", "POST", {
		name: "literal",
		kind,
		config: { url: `${base}/paged`, authType: "bearer", authSecret: "s3cret" },
	});
	expect(res.status).toBe(400);
});

test("bad bearer token fails the sync with a 502", async () => {
	process.env.REST_BAD_TOKEN = "nope";
	const id = await create("bad", {
		url: `${base}/paged`,
		authType: "bearer",
		authSecret: "env:REST_BAD_TOKEN",
		recordPath: "data",
	});
	const { status, body } = await runSync(id);
	expect(status).toBe(502);
	expect(body.error).toContain("401");
});

test("offset pagination reads until a short page", async () => {
	const id = await create("offset", {
		url: `${base}/offset`,
		authType: "bearer",
		authSecret: "env:REST_TEST_TOKEN",
		recordPath: "items",
		pagination: { type: "offset", limitParam: "limit", limit: 3 },
	});
	const { body } = await runSync(id);
	expect(body.result.rowCount).toBe(7);
	expect(hits.some((h) => h.includes("offset=6"))).toBe(true);
});

test("cursor pagination follows the cursor path", async () => {
	const id = await create("cursor", {
		url: `${base}/cursor`,
		authType: "bearer",
		authSecret: "env:REST_TEST_TOKEN",
		recordPath: "data",
		pagination: { type: "cursor", cursorPath: "meta.next" },
	});
	const { body } = await runSync(id);
	expect(body.result.rowCount).toBe(7);
	expect(hits.some((h) => h.includes("cursor=6"))).toBe(true);
});

test("link header pagination follows rel next", async () => {
	const id = await create("link", {
		url: `${base}/link`,
		authType: "bearer",
		authSecret: "env:REST_TEST_TOKEN",
		recordPath: "data",
		pagination: { type: "link-header" },
	});
	const { body } = await runSync(id);
	expect(body.result.rowCount).toBe(7);
	expect(hits.length).toBe(3);
});

test("max pages caps a sync", async () => {
	const id = await create("capped", {
		url: `${base}/link`,
		authType: "bearer",
		authSecret: "env:REST_TEST_TOKEN",
		recordPath: "data",
		maxPages: 2,
		pagination: { type: "link-header" },
	});
	const { body } = await runSync(id);
	expect(body.result.rowCount).toBe(6);
	expect(hits.length).toBe(2);
});

test("api key goes in a header or the query", async () => {
	const header = await create("keyed header", {
		url: `${base}/keyed`,
		authType: "api-key",
		apiKeyName: "X-Api-Key",
		authSecret: "env:REST_TEST_TOKEN",
		recordPath: "data",
	});
	expect((await runSync(header)).body.result.rowCount).toBe(2);
	const query = await create("keyed query", {
		url: `${base}/keyed`,
		authType: "api-key",
		apiKeyIn: "query",
		apiKeyName: "api_key",
		authSecret: "env:REST_TEST_TOKEN",
		recordPath: "data",
	});
	expect((await runSync(query)).body.result.rowCount).toBe(2);
});

test("basic auth sends the encoded credentials", async () => {
	const id = await create("basic", {
		url: `${base}/basic`,
		authType: "basic",
		authUser: "bob",
		authSecret: "env:REST_TEST_TOKEN",
		recordPath: "data",
	});
	expect((await runSync(id)).body.result.rowCount).toBe(1);
});

test("incremental sync feeds the last synced value into the next request", async () => {
	const id = await create("since", {
		url: `${base}/since`,
		authType: "bearer",
		authSecret: "env:REST_TEST_TOKEN",
		recordPath: "data",
		incremental: { param: "since", field: "updated", initial: 102 },
	});
	const first = await runSync(id);
	expect(first.body.result.rowCount).toBe(4);
	expect(hits[0]).toContain("since=102");
	const second = await runSync(id);
	expect(hits[1]).toContain("since=106");
	expect(second.body.result.rowCount).toBe(0);
	expect(second.body.result.appended).toBe(true);
	const preview = await previewRows(first.body.result.datasetRid, 10);
	expect(preview.rows.length).toBe(4);
});

test("5xx exhausts retries, timeouts and redirects fail", async () => {
	const failed = await testConnection({
		url: `${base}/boom`,
		maxRetries: 2,
		backoffMs: 1,
	});
	expect(failed.ok).toBe(false);
	expect(hits.filter((h) => h === "/boom").length).toBe(3);
	const slow = await testConnection({
		url: `${base}/slow`,
		timeoutMs: 50,
		maxRetries: 0,
	});
	expect(slow.ok).toBe(false);
	const moved = await testConnection({ url: `${base}/redirect` });
	expect(moved.ok).toBe(false);
});

test("test connection and schema preview use only the first page", async () => {
	const ok = await testConnection({
		url: `${base}/paged`,
		authType: "bearer",
		authSecret: "s3cret",
		recordPath: "data",
		backoffMs: 1,
		pagination: { type: "page", limitParam: "limit", limit: 3 },
	});
	expect(ok.ok).toBe(true);
	throttled = true;
	hits = [];
	const preview = await schemaPreview({
		url: `${base}/paged`,
		authType: "bearer",
		authSecret: "s3cret",
		recordPath: "data",
		pagination: { type: "page", limitParam: "limit", limit: 3 },
	});
	expect(hits.length).toBe(1);
	expect(preview.columns).toContainEqual({ name: "id", type: "INTEGER" });
	expect(preview.columns).toContainEqual({ name: "owner_name", type: "STRING" });
});

test("preview and test routes resolve secret references", async () => {
	const res = await call(
		restConnectorTools,
		"/fossantir/api/connectors/rest-api/preview",
		"POST",
		{
			config: {
				url: `${base}/keyed`,
				authType: "api-key",
				authSecret: "env:REST_TEST_TOKEN",
				recordPath: "data",
			},
		},
	);
	expect(res.status).toBe(200);
	expect(((await res.json()) as { rows: unknown[] }).rows.length).toBe(2);
	const literal = await call(
		restConnectorTools,
		"/fossantir/api/connectors/rest-api/test",
		"POST",
		{ config: { url: `${base}/keyed`, authSecret: "s3cret" } },
	);
	expect(literal.status).toBe(400);
});

test("private network targets are blocked unless the env allows them", async () => {
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
	try {
		for (const target of [
			`${base}/open`,
			"http://169.254.169.254/latest",
			"http://10.1.2.3/x",
			"http://[::1]/x",
			"http://[fd00::1]/x",
			"http://[::ffff:192.168.0.1]/x",
		])
			await expect(assertPublicTarget(target)).rejects.toThrow(
				"blocked private network target",
			);
		await expect(assertPublicTarget("ftp://8.8.8.8/x")).rejects.toThrow(
			"unsupported protocol",
		);
		await expect(assertPublicTarget("http://8.8.8.8/x")).resolves.toBeUndefined();
		const blocked = await testConnection({ url: `${base}/open` });
		expect(blocked.ok).toBe(false);
		expect(hits.length).toBe(0);
	} finally {
		process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	}
});

test("flatten joins nested keys and stringifies arrays", () => {
	expect(flatten({ a: { b: 1, c: { d: null } }, e: [1, 2], f: {} })).toEqual({
		a_b: 1,
		a_c_d: null,
		e: "[1,2]",
		f: null,
	});
	expect(flatten({ a: { b: 1 } }, ".")).toEqual({ "a.b": 1 });
	expect(flatten("x")).toEqual({ value: "x" });
});

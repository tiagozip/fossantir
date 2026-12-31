import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import {
	formatSince,
	getPath,
	memoryState,
	previewSource,
	RateLimited,
	runSource,
	type SourceSpec,
	setPath,
	type StreamSpec,
	testSource,
} from "../lib/saas-engine";
import { forgetTokens } from "../lib/saas-oauth";
import { restTemplate } from "../lib/saas-sources";

type Body = {
	grant_type?: string;
	client_id?: string;
	client_secret?: string;
	refresh_token?: string;
	variables?: { after?: string };
};

const items = Array.from({ length: 7 }, (_, i) => ({
	id: i + 1,
	name: `item${i + 1}`,
	updated: 100 + i,
	owner: { name: `owner${i + 1}` },
}));

let server: ReturnType<typeof Bun.serve>;
let base = "";
let hits: string[] = [];
let heads: Array<Record<string, string>> = [];
let bodies: unknown[] = [];
let tokenCalls = 0;
let throttled = false;
let revoked = false;

const spec = (
	stream: Partial<StreamSpec>,
	over: Partial<SourceSpec> = {},
): SourceSpec => ({
	id: "t",
	name: "t",
	description: "t",
	category: "t",
	baseUrl: "{baseUrl}",
	fields: [],
	auth: {
		default: "none",
		modes: [
			"none",
			"bearer",
			"api-key",
			"basic",
			"oauth2-client-credentials",
			"oauth2-refresh",
		],
		basicUser: "{username}",
		tokenUrl: "{baseUrl}/token",
	},
	streams: ["s"],
	stream: () => ({ path: "/open", ...stream }),
	...over,
});

const cfg = (extra: Record<string, unknown> = {}) => ({
	baseUrl: base,
	backoffMs: 1,
	...extra,
});

beforeAll(() => {
	process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			hits.push(`${req.method} ${url.pathname}${url.search}`);
			heads.push(Object.fromEntries(req.headers));
			const text = req.method === "POST" ? await req.text() : "";
			let body: Body = {};
			try {
				body = text.startsWith("{")
					? JSON.parse(text)
					: (Object.fromEntries(new URLSearchParams(text)) as Body);
			} catch {}
			if (req.method === "POST") bodies.push(body);
			const q = url.searchParams;
			switch (url.pathname) {
				case "/open":
					return Response.json({ data: items });
				case "/nested":
					return Response.json({
						a: {
							groups: [
								{ rows: [{ id: 1 }, { id: 2 }] },
								{ rows: [{ id: 3 }] },
							],
						},
					});
				case "/offset": {
					const offset = Number(q.get("offset") ?? 0);
					const limit = Number(q.get("limit") ?? 3);
					return Response.json({ items: items.slice(offset, offset + limit) });
				}
				case "/page": {
					const page = Number(q.get("page") ?? 1);
					return Response.json({ data: items.slice((page - 1) * 3, page * 3) });
				}
				case "/cursor": {
					const start = Number(q.get("cursor") ?? 0);
					return Response.json({
						data: items.slice(start, start + 3),
						meta: { next: start + 3 < items.length ? String(start + 3) : null },
					});
				}
				case "/cursor-body": {
					const start = Number(body.variables?.after ?? 0);
					return Response.json({
						data: {
							rows: {
								nodes: items.slice(start, start + 3),
								pageInfo: {
									endCursor: String(start + 3),
									hasNextPage: start + 3 < items.length,
								},
							},
						},
					});
				}
				case "/last-id": {
					const after = Number(q.get("starting_after") ?? 0);
					return Response.json({
						data: items.slice(after, after + 3),
						has_more: after + 3 < items.length,
					});
				}
				case "/next-url": {
					const p = Number(q.get("p") ?? 1);
					return Response.json({
						data: items.slice((p - 1) * 3, p * 3),
						next: p < 3 ? `/next-url?p=${p + 1}` : null,
					});
				}
				case "/evil-next":
					return Response.json({
						data: items.slice(0, 1),
						next: "http://example.invalid/steal",
					});
				case "/link": {
					const p = Number(q.get("p") ?? 1);
					const headers = new Headers();
					if (p < 3)
						headers.set("link", `<${base}/link?p=${p + 1}>; rel="next"`);
					return Response.json(
						{ data: items.slice((p - 1) * 3, p * 3) },
						{ headers },
					);
				}
				case "/throttle":
					if (!throttled) {
						throttled = true;
						return new Response("slow", {
							status: 429,
							headers: { "retry-after": "0" },
						});
					}
					return Response.json({ data: items.slice(0, 2) });
				case "/long-throttle":
					return new Response("slow", {
						status: 429,
						headers: { "retry-after": "3600" },
					});
				case "/gh-limit":
					if (!throttled) {
						throttled = true;
						return new Response("limit", {
							status: 403,
							headers: {
								"x-ratelimit-remaining": "0",
								"x-ratelimit-reset": "0",
							},
						});
					}
					return Response.json({ data: items.slice(0, 1) });
				case "/boom":
					return new Response("no", { status: 500 });
				case "/ok-false":
					return Response.json({ ok: false, error: "invalid_auth" });
				case "/gql-error":
					return Response.json({ errors: [{ message: "bad field" }] });
				case "/redirect":
					return new Response(null, {
						status: 302,
						headers: { location: "/open" },
					});
				case "/html":
					return new Response("<html>", { status: 200 });
				case "/since": {
					const since = Number(q.get("since") ?? 0);
					return Response.json({ data: items.filter((r) => r.updated > since) });
				}
				case "/secured":
					if (req.headers.get("authorization") === "Bearer tok-1" && !revoked)
						return Response.json({ data: items.slice(0, 2) });
					if (/^Bearer tok-[2-9]$/.test(req.headers.get("authorization") ?? "") && revoked)
						return Response.json({ data: items.slice(0, 3) });
					return new Response("no", { status: 401 });
				case "/token": {
					tokenCalls++;
					if (body.grant_type === "client_credentials") {
						if (body.client_id !== "cid" || body.client_secret !== "csec")
							return Response.json({ error: "invalid_client" }, { status: 401 });
						return Response.json({
							access_token: `tok-${tokenCalls}`,
							expires_in: 3600,
						});
					}
					if (body.grant_type === "refresh_token") {
						if (
							!body.refresh_token?.startsWith("r1") &&
							!body.refresh_token?.startsWith("rot-")
						)
							return Response.json(
								{ error: "invalid_grant", error_description: "bad refresh" },
								{ status: 400 },
							);
						return Response.json({
							access_token: `tok-${tokenCalls}`,
							expires_in: 3600,
							refresh_token: `rot-${tokenCalls}`,
						});
					}
					return Response.json(
						{ error: "unsupported_grant_type" },
						{ status: 400 },
					);
				}
				case "/basic":
					return req.headers.get("authorization") ===
						`Basic ${Buffer.from("bob:pw").toString("base64")}`
						? Response.json({ data: items.slice(0, 1) })
						: new Response("no", { status: 401 });
				case "/keyed":
					return req.headers.get("x-key") === "k" || q.get("api_key") === "k"
						? Response.json({ data: items.slice(0, 1) })
						: new Response("no", { status: 401 });
				case "/empty":
					return new Response(null, { status: 204 });
			}
			return new Response("missing", { status: 404 });
		},
	});
	base = `http://127.0.0.1:${server.port}`;
});

beforeEach(() => {
	hits = [];
	heads = [];
	bodies = [];
	tokenCalls = 0;
	throttled = false;
	revoked = false;
	forgetTokens();
});

afterAll(() => {
	server.stop(true);
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
});

const ids = (rows: Array<Record<string, unknown>>) => rows.map((r) => r.id);

test("json path supports wildcards, indexes and quoted keys", () => {
	const data = {
		a: {
			groups: [{ rows: [{ id: 1 }, { id: 2 }] }, { rows: [{ id: 3 }] }],
		},
		"x.y": [{ id: 9 }],
	};
	expect(getPath(data, "a.groups[*].rows")).toEqual([
		{ id: 1 },
		{ id: 2 },
		{ id: 3 },
	]);
	expect(getPath(data, "$.a.groups[1].rows[0].id")).toBe(3);
	expect(getPath(data, "['x.y'][0].id")).toBe(9);
	expect(getPath(data, "a.missing.deep")).toBeUndefined();
	const target: Record<string, unknown> = {};
	setPath(target, "variables.after", "c1");
	expect(target).toEqual({ variables: { after: "c1" } });
});

test("formats a since value for different apis", () => {
	expect(formatSince("2024-03-05T10:20:30.000Z", "epoch")).toBe("1709634030");
	expect(formatSince(1709634030, "epoch-ms")).toBe("1709634030000");
	expect(formatSince("2024-03-05T10:20:30.000Z", "date")).toBe("2024-03-05");
	expect(formatSince("2024-03-05T10:20:30.000Z", "jql")).toBe("2024/03/05 10:20");
	expect(formatSince("2024-03-05T10:20:30.123Z", "soql")).toBe(
		"2024-03-05T10:20:30.123Z",
	);
});

test("extracts records through wildcard paths", async () => {
	const result = await runSource(
		spec({ path: "/nested", recordPath: "a.groups[*].rows" }),
		cfg(),
	);
	expect(ids(result.rows)).toEqual([1, 2, 3]);
});

test("offset, page, cursor, last-id, next-url and link-header paging all collect 7 rows", async () => {
	const run = async (stream: Partial<StreamSpec>) =>
		ids((await runSource(spec(stream), cfg())).rows);
	const all = [1, 2, 3, 4, 5, 6, 7];
	expect(
		await run({
			path: "/offset",
			recordPath: "items",
			pagination: { type: "offset", limit: 3, limitParam: "limit" },
		}),
	).toEqual(all);
	expect(
		await run({
			path: "/page",
			recordPath: "data",
			pagination: { type: "page", limit: 3, limitParam: "limit" },
		}),
	).toEqual(all);
	expect(
		await run({
			path: "/cursor",
			recordPath: "data",
			pagination: {
				type: "cursor",
				cursorPath: "meta.next",
				cursorParam: "cursor",
			},
		}),
	).toEqual(all);
	expect(
		await run({
			path: "/last-id",
			recordPath: "data",
			pagination: {
				type: "last-id",
				param: "starting_after",
				hasMorePath: "has_more",
			},
		}),
	).toEqual(all);
	expect(
		await run({
			path: "/next-url",
			recordPath: "data",
			pagination: { type: "next-url", nextPath: "next" },
		}),
	).toEqual(all);
	expect(
		await run({
			path: "/link",
			recordPath: "data",
			pagination: { type: "link-header" },
		}),
	).toEqual(all);
});

test("cursor paging inside a post body stops on hasNextPage", async () => {
	const result = await runSource(
		spec({
			path: "/cursor-body",
			method: "POST",
			body: { query: "q", variables: {} },
			recordPath: "data.rows.nodes",
			pagination: {
				type: "cursor",
				cursorPath: "data.rows.pageInfo.endCursor",
				cursorParam: "variables.after",
				in: "body",
				hasMorePath: "data.rows.pageInfo.hasNextPage",
			},
		}),
		cfg(),
	);
	expect(ids(result.rows)).toEqual([1, 2, 3, 4, 5, 6, 7]);
	expect(result.pages).toBe(3);
	expect((bodies[1] as { variables: { after: string } }).variables.after).toBe(
		"3",
	);
});

test("refuses to follow a pagination link to another origin", async () => {
	await expect(
		runSource(
			spec({
				path: "/evil-next",
				recordPath: "data",
				pagination: { type: "next-url", nextPath: "next" },
			}),
			cfg(),
		),
	).rejects.toThrow("refusing to follow");
});

test("maxPages truncates and reports it", async () => {
	const result = await runSource(
		spec({
			path: "/page",
			recordPath: "data",
			pagination: { type: "page", limit: 3, limitParam: "limit" },
		}),
		cfg({ maxPages: 2 }),
	);
	expect(result.rows.length).toBe(6);
	expect(result.truncated).toBe(true);
});

test("retries a 429 honoring retry-after and a github style 403 limit", async () => {
	const a = await runSource(
		spec({ path: "/throttle", recordPath: "data" }),
		cfg(),
	);
	expect(a.rows.length).toBe(2);
	expect(hits.length).toBe(2);
	throttled = false;
	const b = await runSource(
		spec({ path: "/gh-limit", recordPath: "data" }),
		cfg(),
	);
	expect(b.rows.length).toBe(1);
});

test("gives up with a rate limit error when retry-after is longer than maxWaitMs", async () => {
	await expect(
		runSource(
			spec({ path: "/long-throttle", recordPath: "data" }),
			cfg({ maxWaitMs: 100 }),
		),
	).rejects.toBeInstanceOf(RateLimited);
});

test("retries 5xx then fails with an attempt count", async () => {
	await expect(
		runSource(spec({ path: "/boom" }), cfg({ maxRetries: 2 })),
	).rejects.toThrow("after 3 attempts");
	expect(hits.length).toBe(3);
});

test("does not follow redirects and rejects non json bodies", async () => {
	await expect(runSource(spec({ path: "/redirect" }), cfg())).rejects.toThrow(
		"redirect",
	);
	await expect(runSource(spec({ path: "/html" }), cfg())).rejects.toThrow(
		"not valid json",
	);
	expect((await runSource(spec({ path: "/empty" }), cfg())).rows).toEqual([]);
});

test("failIf turns an application level error into a failure", async () => {
	await expect(
		runSource(
			spec({
				path: "/ok-false",
				failIf: { path: "ok", equals: false, messagePath: "error" },
			}),
			cfg(),
		),
	).rejects.toThrow("invalid_auth");
	await expect(
		runSource(
			spec({
				path: "/gql-error",
				failIf: { path: "errors[0]", messagePath: "errors[0].message" },
			}),
			cfg(),
		),
	).rejects.toThrow("bad field");
});

test("throttles to requestsPerSecond", async () => {
	const started = Date.now();
	await runSource(
		spec({
			path: "/page",
			recordPath: "data",
			pagination: { type: "page", limit: 3, limitParam: "limit" },
		}),
		cfg({ requestsPerSecond: 20 }),
	);
	expect(Date.now() - started).toBeGreaterThanOrEqual(90);
});

test("supports bearer, basic and api key auth in header and query", async () => {
	await runSource(
		spec({ path: "/open", recordPath: "data" }),
		cfg({ authType: "bearer", token: "abc" }),
	);
	expect(heads[0].authorization).toBe("Bearer abc");
	const basic = await runSource(
		spec({ path: "/basic", recordPath: "data" }),
		cfg({ authType: "basic", username: "bob", password: "pw" }),
	);
	expect(basic.rows.length).toBe(1);
	const keySpec = spec({ path: "/keyed", recordPath: "data" });
	const header = await runSource(
		keySpec,
		cfg({ authType: "api-key", token: "k", apiKeyName: "x-key" }),
	);
	expect(header.rows.length).toBe(1);
	const query = await runSource(
		keySpec,
		cfg({
			authType: "api-key",
			token: "k",
			apiKeyIn: "query",
			apiKeyName: "api_key",
		}),
	);
	expect(query.rows.length).toBe(1);
	await expect(
		runSource(keySpec, cfg({ authType: "bearer" })),
	).rejects.toThrow("config.token is required");
	await expect(
		runSource(
			spec({}, { auth: { default: "none", modes: ["none"] } }),
			cfg({ authType: "basic" }),
		),
	).rejects.toThrow("not supported");
});

test("oauth2 client credentials fetches a token once and caches it", async () => {
	const config = cfg({
		authType: "oauth2-client-credentials",
		clientId: "cid",
		clientSecret: "csec",
	});
	const s = spec({ path: "/secured", recordPath: "data" });
	const first = await runSource(s, config);
	await runSource(s, config);
	expect(first.rows.length).toBe(2);
	expect(tokenCalls).toBe(1);
});

test("oauth2 refreshes the token once after a 401", async () => {
	const config = cfg({
		authType: "oauth2-client-credentials",
		clientId: "cid",
		clientSecret: "csec",
	});
	const s = spec({ path: "/secured", recordPath: "data" });
	await runSource(s, config);
	revoked = true;
	const again = await runSource(s, config);
	expect(tokenCalls).toBe(2);
	expect(again.rows.length).toBe(3);
});

test("oauth2 refresh token grant uses the rotated refresh token, even after the cache is lost", async () => {
	const first = `r1-${crypto.randomUUID()}`;
	const config = cfg({
		authType: "oauth2-refresh",
		clientId: "cid",
		clientSecret: "csec",
		refreshToken: first,
	});
	const s = spec({ path: "/secured", recordPath: "data" });
	await runSource(s, config);
	revoked = true;
	await runSource(s, config);
	forgetTokens();
	await runSource(s, config);
	const used = bodies
		.filter((b) => (b as { grant_type: string }).grant_type === "refresh_token")
		.map((b) => (b as { refresh_token: string }).refresh_token);
	expect(used).toEqual([first, "rot-1", "rot-2"]);
});

test("a failed token request surfaces the provider reason without secrets", async () => {
	const config = cfg({
		authType: "oauth2-client-credentials",
		clientId: "cid",
		clientSecret: "wrong",
	});
	const error = await runSource(spec({ path: "/secured" }), config).catch(
		(e: Error) => e,
	);
	expect((error as Error).message).toContain("invalid_client");
	expect((error as Error).message).not.toContain("wrong");
});

test("incremental sync sends since, keeps the cursor and merges rows by key", async () => {
	const state = memoryState();
	const s = spec({
		path: "/since",
		recordPath: "data",
		incremental: { field: "updated", param: "since" },
	});
	const first = await runSource(s, cfg({ syncMode: "incremental" }), { state });
	expect(first.rows.length).toBe(7);
	expect(first.cursor).toBe(106);
	const second = await runSource(s, cfg({ syncMode: "incremental" }), {
		state,
	});
	expect(hits.at(-1)).toContain("since=106");
	expect(second.rows.length).toBe(7);
	const full = await runSource(s, cfg(), { state });
	expect(hits.at(-1)).not.toContain("since=");
	expect(full.rows.length).toBe(7);
});

test("preview and test helpers infer columns and report failures", async () => {
	const preview = await previewSource(
		spec({ path: "/open", recordPath: "data" }),
		cfg(),
	);
	expect(preview.columns).toEqual([
		{ name: "id", type: "INTEGER" },
		{ name: "name", type: "STRING" },
		{ name: "updated", type: "INTEGER" },
		{ name: "owner_name", type: "STRING" },
	]);
	expect(
		(await testSource(spec({ path: "/open", recordPath: "data" }), cfg())).ok,
	).toBe(true);
	const bad = await testSource(spec({ path: "/nope" }), cfg());
	expect(bad.ok).toBe(false);
});

test("blocks private targets unless allowed", async () => {
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
	try {
		await expect(runSource(spec({ path: "/open" }), cfg())).rejects.toThrow(
			"blocked private network target",
		);
	} finally {
		process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	}
});

test("rest template reads json config for query, pagination and incremental", async () => {
	const result = await runSource(restTemplate, {
		baseUrl: base,
		path: "/page",
		recordPath: "data",
		pagination: JSON.stringify({ type: "page", limit: 3, limitParam: "limit" }),
		backoffMs: 1,
	});
	expect(result.rows.length).toBe(7);
	await expect(
		runSource(restTemplate, { baseUrl: base, path: "/open", method: "DELETE" }),
	).rejects.toThrow("GET or POST");
	await expect(
		runSource(restTemplate, { baseUrl: base, query: "{nope" }),
	).rejects.toThrow("json object");
	await expect(runSource(restTemplate, {})).rejects.toThrow(
		"config.baseUrl is required",
	);
});

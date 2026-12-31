import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import {
	memoryState,
	resolveBase,
	runSource,
	type SourceSpec,
} from "../lib/saas-engine";
import { forgetTokens } from "../lib/saas-oauth";
import { sourceById, sources } from "../lib/saas-registry";
import { notionValue } from "../lib/saas-sources";

type Call = {
	method: string;
	path: string;
	query: Record<string, string>;
	headers: Record<string, string>;
	body: unknown;
};

type Handler = (call: Call) => Response | Record<string, unknown> | unknown[];

let server: ReturnType<typeof Bun.serve>;
let base = "";
let calls: Call[] = [];
let routes = new Map<string, Handler>();

const route = (key: string, handler: Handler) => routes.set(key, handler);

beforeAll(() => {
	process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			const text = await req.text();
			let body: unknown = text;
			try {
				body = JSON.parse(text);
			} catch {}
			const call: Call = {
				method: req.method,
				path: url.pathname,
				query: Object.fromEntries(url.searchParams),
				headers: Object.fromEntries(req.headers),
				body,
			};
			calls.push(call);
			const handler = routes.get(`${req.method} ${url.pathname}`);
			if (!handler) return new Response("missing", { status: 404 });
			const out = handler(call);
			return out instanceof Response ? out : Response.json(out);
		},
	});
	base = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
	server.stop(true);
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
});

beforeEach(() => {
	calls = [];
	routes = new Map();
	forgetTokens();
});

const spec = (id: string) => {
	const found = sourceById(id);
	if (!found) throw new Error(`no source ${id}`);
	return found;
};

const pull = (
	id: string,
	config: Record<string, unknown>,
	state = memoryState(),
	mode?: "incremental",
) =>
	runSource(
		spec(id),
		{ baseUrl: base, backoffMs: 1, requestsPerSecond: 0, ...config },
		{ state, mode },
	);

test("catalog has at least nineteen sources and every one declares fields and streams", () => {
	expect(sources.length).toBeGreaterThanOrEqual(19);
	const ids = new Set<string>();
	for (const s of sources) {
		expect(ids.has(s.id)).toBe(false);
		ids.add(s.id);
		expect(s.streams.length).toBeGreaterThan(0);
		expect(s.auth.modes).toContain(s.auth.default);
		for (const stream of s.streams) expect(typeof stream).toBe("string");
	}
});

test("base url templates validate host parts and urls", () => {
	const shopify = spec("shopify");
	expect(
		resolveBase(shopify, { shop: "acme", apiVersion: "2025-01" }),
	).toBe("https://acme.myshopify.com/admin/api/2025-01");
	expect(() => resolveBase(shopify, { shop: "a/b", apiVersion: "x" })).toThrow(
		"invalid characters",
	);
	expect(() => resolveBase(shopify, { apiVersion: "x" })).toThrow(
		"config.shop is required",
	);
	expect(() => resolveBase(spec("salesforce"), { instanceUrl: "ftp://x" })).toThrow(
		"http or https",
	);
	expect(resolveBase(spec("salesforce"), { instanceUrl: "https://x.my.salesforce.com/" })).toBe(
		"https://x.my.salesforce.com",
	);
	expect(() => resolveBase(spec("stripe"), { baseUrl: "javascript:1" })).toThrow(
		"http or https",
	);
});

test("salesforce uses oauth client credentials, soql, next records url and incremental where", async () => {
	route("POST /services/oauth2/token", () => ({ access_token: "sf-tok", expires_in: 7200 }));
	route("GET /services/data/v62.0/query", (c) =>
		c.query.q.includes("SystemModstamp >")
			? { records: [], done: true }
			: {
					done: false,
					nextRecordsUrl: "/services/data/v62.0/query/01g-2000",
					records: [
						{ attributes: { type: "Account" }, Id: "001A", Name: "Acme", SystemModstamp: "2024-05-01T10:00:00.000+0000" },
					],
				},
	);
	route("GET /services/data/v62.0/query/01g-2000", () => ({
		done: true,
		records: [{ attributes: { type: "Account" }, Id: "001B", Name: "Globex", SystemModstamp: "2024-05-02T10:00:00.000+0000" }],
	}));
	const state = memoryState();
	const config = { instanceUrl: base, stream: "Account", clientId: "cid", clientSecret: "cs", where: "Industry = 'Tech'" };
	const result = await pull("salesforce", config, state, "incremental");
	expect(result.rows.map((r) => r.Id)).toEqual(["001A", "001B"]);
	expect(Object.keys(result.rows[0])).not.toContain("attributes_type");
	expect(calls[0].body).toContain("client_credentials");
	const query = calls.find((c) => c.path.endsWith("/query"))?.query.q ?? "";
	expect(query).toBe(
		"SELECT Id, Name, Type, Industry, BillingCountry, AnnualRevenue, NumberOfEmployees, OwnerId, CreatedDate, SystemModstamp FROM Account WHERE (Industry = 'Tech') ORDER BY SystemModstamp ASC",
	);
	expect(calls.find((c) => c.path.endsWith("/query"))?.headers.authorization).toBe("Bearer sf-tok");
	calls = [];
	await pull("salesforce", config, state, "incremental");
	expect(calls.find((c) => c.path.endsWith("/query"))?.query.q).toContain(
		"WHERE (Industry = 'Tech') AND (SystemModstamp > 2024-05-02T10:00:00.000Z)",
	);
	await expect(pull("salesforce", { instanceUrl: base, stream: "Acc; DROP", token: "x", authType: "bearer" })).rejects.toThrow("invalid sobject name");
});

test("hubspot lists objects with after cursor, then searches by last modified when incremental", async () => {
	route("GET /crm/v3/objects/contacts", (c) =>
		c.query.after === "page2"
			? { results: [{ id: "2", properties: { email: "b@x.io" }, updatedAt: "2024-06-02T00:00:00Z" }] }
			: {
					results: [{ id: "1", properties: { email: "a@x.io", firstname: "A" }, updatedAt: "2024-06-01T00:00:00Z" }],
					paging: { next: { after: "page2" } },
				},
	);
	route("POST /crm/v3/objects/contacts/search", () => ({
		results: [{ id: "3", properties: { email: "c@x.io" }, updatedAt: "2024-06-03T00:00:00Z" }],
	}));
	const state = memoryState();
	const config = { stream: "contacts", authType: "bearer", token: "pat", properties: "email,firstname" };
	const first = await pull("hubspot", config, state, "incremental");
	expect(first.rows.map((r) => r.email)).toEqual(["a@x.io", "b@x.io"]);
	expect(first.rows[0].properties_email).toBeUndefined();
	expect(calls[0].query.properties).toBe("email,firstname");
	expect(calls[0].headers.authorization).toBe("Bearer pat");
	calls = [];
	const second = await pull("hubspot", config, state, "incremental");
	const search = calls[0].body as { filterGroups: Array<{ filters: Array<{ value: string; operator: string }> }>; properties: string[] };
	expect(calls[0].method).toBe("POST");
	expect(search.filterGroups[0].filters[0]).toMatchObject({ operator: "GTE", value: String(Date.parse("2024-06-02T00:00:00Z")) });
	expect(search.properties).toEqual(["email", "firstname"]);
	expect(second.rows.map((r) => r.id)).toEqual(["1", "2", "3"]);
});

test("hubspot refresh token auth hits the hubspot token endpoint shape", async () => {
	route("POST /token", () => ({ access_token: "hs-acc", expires_in: 1800 }));
	route("GET /crm/v3/owners", () => ({ results: [{ id: "9", email: "o@x.io" }] }));
	const result = await pull("hubspot", {
		stream: "owners",
		authType: "oauth2-refresh",
		clientId: "c",
		clientSecret: "s",
		refreshToken: "r",
		tokenUrl: `${base}/token`,
	});
	expect(result.rows[0].email).toBe("o@x.io");
	expect(calls[1].headers.authorization).toBe("Bearer hs-acc");
});

test("zendesk exports tickets incrementally with basic token auth and follows next_page", async () => {
	route("GET /api/v2/incremental/tickets.json", (c) =>
		c.query.cursor
			? { tickets: [{ id: 2, subject: "b", generated_timestamp: 1700000200 }], end_of_stream: true, next_page: null }
			: {
					tickets: [{ id: 1, subject: "a", generated_timestamp: 1700000100 }],
					end_of_stream: false,
					next_page: `${base}/api/v2/incremental/tickets.json?start_time=0&cursor=2`,
				},
	);
	route("GET /api/v2/users.json", (c) =>
		c.query["page[after]"]
			? { users: [{ id: 6 }], meta: { has_more: false }, links: { next: null } }
			: { users: [{ id: 5 }], meta: { has_more: true }, links: { next: `${base}/api/v2/users.json?page[size]=100&page[after]=x` } },
	);
	const state = memoryState();
	const config = { email: "ag@x.io", token: "zt", stream: "tickets" };
	const result = await pull("zendesk", config, state, "incremental");
	expect(result.rows.map((r) => r.id)).toEqual([1, 2]);
	expect(calls[0].query.start_time).toBe("0");
	expect(calls[0].headers.authorization).toBe(`Basic ${Buffer.from("ag@x.io/token:zt").toString("base64")}`);
	calls = [];
	await pull("zendesk", config, state, "incremental");
	expect(calls[0].query.start_time).toBe("1700000200");
	const users = await pull("zendesk", { ...config, stream: "users" });
	expect(users.rows.map((r) => r.id)).toEqual([5, 6]);
	expect(users.pages).toBe(2);
});

test("jira searches issues with jql and next page tokens, and lists projects and users", async () => {
	route("GET /rest/api/3/search/jql", (c) =>
		c.query.nextPageToken
			? { issues: [{ id: "2", key: "P-2", fields: { summary: "two", updated: "2024-07-02T10:00:00.000+0000" } }] }
			: {
					issues: [{ id: "1", key: "P-1", fields: { summary: "one", updated: "2024-07-01T10:00:00.000+0000" } }],
					nextPageToken: "tok2",
				},
	);
	route("GET /rest/api/3/project/search", (c) =>
		c.query.startAt === "0"
			? { values: [{ id: "10", key: "P" }], isLast: false }
			: { values: [{ id: "11", key: "Q" }], isLast: true },
	);
	route("GET /rest/api/3/users/search", (c) => (c.query.startAt === "0" ? [{ accountId: "a" }, { accountId: "b" }] : []));
	const state = memoryState();
	const config = { email: "me@x.io", token: "jt", stream: "issues", jql: "project = P ORDER BY created DESC" };
	const issues = await pull("jira", config, state, "incremental");
	expect(issues.rows.map((r) => r.key)).toEqual(["P-1", "P-2"]);
	expect(issues.rows[0].fields_summary).toBe("one");
	expect(calls[0].query.jql).toBe("(project = P) ORDER BY updated ASC");
	expect(calls[0].query.fields).toBe("*all");
	calls = [];
	await pull("jira", config, state, "incremental");
	expect(calls[0].query.jql).toBe('(project = P) AND updated >= "2024/07/02 10:00" ORDER BY updated ASC');
	const projects = await pull("jira", { ...config, stream: "projects" });
	expect(projects.rows.map((r) => r.key)).toEqual(["P", "Q"]);
	const users = await pull("jira", { ...config, stream: "users" });
	expect(users.rows.length).toBe(2);
});

test("github follows link headers, sends api version headers and filters pulls by updated_at", async () => {
	route("GET /repos/octo/hello/issues", (c) => {
		const page = Number(c.query.page ?? 1);
		const headers = new Headers();
		if (page === 1) headers.set("link", `<${base}/repos/octo/hello/issues?per_page=100&page=2>; rel="next", <${base}/x>; rel="last"`);
		return Response.json(
			page === 1
				? [{ id: 1, number: 1, title: "one", updated_at: "2024-08-01T00:00:00Z" }]
				: [{ id: 2, number: 2, title: "two", updated_at: "2024-08-02T00:00:00Z" }],
			{ headers },
		);
	});
	route("GET /repos/octo/hello/pulls", () => [
		{ id: 5, updated_at: "2024-08-01T00:00:00Z" },
		{ id: 6, updated_at: "2024-08-05T00:00:00Z" },
	]);
	route("GET /repos/octo/hello/stargazers", () => [{ starred_at: "2024-01-01T00:00:00Z", user: { id: 77, login: "fan" } }]);
	route("GET /users/octo/repos", () => [{ id: 1, name: "hello", updated_at: "2024-08-01T00:00:00Z" }]);
	const state = memoryState();
	const config = { owner: "octo", repo: "hello", token: "ghp", authType: "bearer" };
	const issues = await pull("github", { ...config, stream: "issues" }, state, "incremental");
	expect(issues.rows.map((r) => r.id)).toEqual([1, 2]);
	expect(calls[0].headers["x-github-api-version"]).toBe("2022-11-28");
	expect(calls[0].headers.accept).toBe("application/vnd.github+json");
	expect(calls[0].query).toMatchObject({ state: "all", sort: "updated", direction: "asc", per_page: "100" });
	calls = [];
	await pull("github", { ...config, stream: "issues" }, state, "incremental");
	expect(calls[0].query.since).toBe("2024-08-02T00:00:00.000Z");
	const pullsState = memoryState();
	await pull("github", { ...config, stream: "pulls" }, pullsState, "incremental");
	const later = await pull("github", { ...config, stream: "pulls" }, pullsState, "incremental");
	expect(later.rows.map((r) => r.id)).toEqual([5, 6]);
	const stars = await pull("github", { ...config, stream: "stargazers" });
	expect(stars.rows[0]).toEqual({ starred_at: "2024-01-01T00:00:00Z", user_id: 77, user_login: "fan" });
	expect(calls.at(-1)?.headers.accept).toBe("application/vnd.github.star+json");
	const repos = await pull("github", { ...config, stream: "repos" });
	expect(repos.rows[0].name).toBe("hello");
	await expect(pull("github", { token: "x", authType: "bearer", stream: "issues" })).rejects.toThrow("config.owner is required");
});

test("gitlab authenticates with the private token header and url encodes project paths", async () => {
	route("GET /projects/group%2Fproj/issues", () => [{ id: 1, iid: 1, title: "i", updated_at: "2024-09-01T00:00:00Z" }]);
	route("GET /projects", () => [{ id: 3, name: "p", last_activity_at: "2024-09-03T00:00:00Z" }]);
	const issues = await pull("gitlab", { token: "glpat", projectId: "group/proj", stream: "issues" });
	expect(issues.rows[0].title).toBe("i");
	expect(calls[0].headers["private-token"]).toBe("glpat");
	expect(calls[0].query).toMatchObject({ scope: "all", order_by: "updated_at", sort: "asc" });
	const state = memoryState();
	await pull("gitlab", { token: "glpat", stream: "projects" }, state, "incremental");
	calls = [];
	await pull("gitlab", { token: "glpat", stream: "projects" }, state, "incremental");
	expect(calls[0].query.last_activity_after).toBe("2024-09-03T00:00:00.000Z");
});

test("slack pages by cursor, raises ok false errors and syncs history incrementally by ts", async () => {
	route("GET /conversations.list", (c) =>
		c.query.cursor
			? { ok: true, channels: [{ id: "C2", name: "random" }], response_metadata: { next_cursor: "" } }
			: { ok: true, channels: [{ id: "C1", name: "general" }], response_metadata: { next_cursor: "dXNlcjpVMA==" } },
	);
	route("GET /conversations.history", (c) =>
		c.query.channel === "CBAD"
			? { ok: false, error: "channel_not_found" }
			: { ok: true, messages: [{ ts: "1700000200.000100", text: "b" }, { ts: "1700000100.000100", text: "a" }] },
	);
	const channels = await pull("slack", { token: "xoxb", authType: "bearer", stream: "channels" });
	expect(channels.rows.map((r) => r.name)).toEqual(["general", "random"]);
	expect(calls[0].query.limit).toBe("200");
	const state = memoryState();
	const config = { token: "xoxb", authType: "bearer", stream: "messages", channel: "C1" };
	const first = await pull("slack", config, state, "incremental");
	expect(first.rows.length).toBe(2);
	expect(first.cursor).toBe("1700000200.000100");
	calls = [];
	await pull("slack", config, state, "incremental");
	expect(calls[0].query.oldest).toBe("1700000200.000100");
	await expect(pull("slack", { ...config, channel: "CBAD" })).rejects.toThrow("channel_not_found");
	await expect(pull("slack", { token: "x", stream: "messages" })).rejects.toThrow("config.channel is required");
});

test("google sheets turns the first row into a header and refreshes oauth tokens", async () => {
	route("POST /token", () => ({ access_token: "g-acc", expires_in: 3599 }));
	route("GET /v4/spreadsheets/sheet1/values/Data!A1%3AC4", () => ({
		range: "Data!A1:C4",
		values: [["name", "qty", ""], ["apple", 3, "x"], ["pear", 5], ["plum"]],
	}));
	route("GET /v4/spreadsheets/sheet1", () => ({
		sheets: [{ properties: { sheetId: 0, title: "Data" } }, { properties: { sheetId: 5, title: "Other" } }],
	}));
	const config = {
		spreadsheetId: "sheet1",
		range: "Data!A1:C4",
		clientId: "c",
		clientSecret: "s",
		refreshToken: "r",
		tokenUrl: `${base}/token`,
	};
	const values = await pull("google-sheets", { ...config, stream: "values" });
	expect(values.rows).toEqual([
		{ name: "apple", qty: 3, column_3: "x" },
		{ name: "pear", qty: 5, column_3: null },
		{ name: "plum", qty: null, column_3: null },
	]);
	expect(calls[1].headers.authorization).toBe("Bearer g-acc");
	expect(calls[1].query.valueRenderOption).toBe("UNFORMATTED_VALUE");
	const sheets = await pull("google-sheets", { ...config, stream: "sheets" });
	expect(sheets.rows.map((r) => r.title)).toEqual(["Data", "Other"]);
	calls = [];
	await pull("google-sheets", { spreadsheetId: "sheet1", range: "Data!A1:C4", authType: "api-key", token: "AIza" });
	expect(calls[0].query.key).toBe("AIza");
});

test("airtable merges fields into rows, pages by offset and filters by modified time", async () => {
	route("GET /v0/appX/Tasks", (c) =>
		c.query.offset
			? { records: [{ id: "rec2", createdTime: "t", fields: { Name: "two", "Last Modified": "2024-10-02T00:00:00.000Z" } }] }
			: {
					records: [{ id: "rec1", createdTime: "t", fields: { Name: "one", "Last Modified": "2024-10-01T00:00:00.000Z" } }],
					offset: "itrXYZ/rec1",
				},
	);
	route("GET /v0/meta/bases/appX/tables", () => ({ tables: [{ id: "tbl1", name: "Tasks" }] }));
	const state = memoryState();
	const config = { token: "pat", authType: "bearer", baseId: "appX", table: "Tasks", modifiedField: "Last Modified", view: "Grid" };
	const first = await pull("airtable", config, state, "incremental");
	expect(first.rows).toEqual([
		{ id: "rec1", createdTime: "t", Name: "one", "Last Modified": "2024-10-01T00:00:00.000Z" },
		{ id: "rec2", createdTime: "t", Name: "two", "Last Modified": "2024-10-02T00:00:00.000Z" },
	]);
	expect(calls[0].query).toMatchObject({ pageSize: "100", view: "Grid" });
	calls = [];
	await pull("airtable", config, state, "incremental");
	expect(calls[0].query.filterByFormula).toBe("IS_AFTER({Last Modified}, '2024-10-02T00:00:00.000Z')");
	const tables = await pull("airtable", { ...config, stream: "tables" });
	expect(tables.rows[0].name).toBe("Tasks");
});

test("notion queries a database with body cursors and flattens property values", async () => {
	route("POST /v1/databases/db1/query", (c) => {
		const body = c.body as { start_cursor?: string; filter?: unknown };
		if (body.start_cursor === "c2")
			return { results: [page("p2", "Two", "2024-11-02T00:00:00.000Z")], has_more: false, next_cursor: null };
		return { results: [page("p1", "One", "2024-11-01T00:00:00.000Z")], has_more: true, next_cursor: "c2" };
	});
	route("GET /v1/users", () => ({ results: [{ id: "u1", name: "Ann" }], has_more: false, next_cursor: null }));
	const page = (id: string, title: string, edited: string) => ({
		id,
		created_time: "2024-01-01T00:00:00.000Z",
		last_edited_time: edited,
		archived: false,
		url: `https://notion.so/${id}`,
		properties: {
			Name: { type: "title", title: [{ plain_text: title }] },
			Status: { type: "status", status: { name: "Doing" } },
			Tags: { type: "multi_select", multi_select: [{ name: "a" }, { name: "b" }] },
			Due: { type: "date", date: { start: "2024-12-01" } },
			Points: { type: "number", number: 8 },
		},
	});
	const state = memoryState();
	const config = { token: "secret_n", authType: "bearer", databaseId: "db1", stream: "database" };
	const first = await pull("notion", config, state, "incremental");
	expect(first.rows[0]).toMatchObject({ id: "p1", Name: "One", Status: "Doing", Tags: "a,b", Due: "2024-12-01", Points: 8 });
	expect(first.rows.length).toBe(2);
	expect(calls[0].headers["notion-version"]).toBe("2022-06-28");
	expect((calls[0].body as { page_size: number }).page_size).toBe(100);
	calls = [];
	await pull("notion", config, state, "incremental");
	expect((calls[0].body as { filter: { last_edited_time: { on_or_after: string } } }).filter.last_edited_time.on_or_after).toBe("2024-11-02T00:00:00.000Z");
	const users = await pull("notion", { ...config, stream: "users" });
	expect(users.rows[0].name).toBe("Ann");
	expect(notionValue({ type: "formula", formula: { type: "string", string: "f" } })).toBe("f");
	expect(notionValue({ type: "relation", relation: [{ id: "a" }, { id: "b" }] })).toBe("a,b");
});

test("stripe pages with starting_after and requests created since the last sync", async () => {
	route("GET /v1/customers", (c) =>
		c.query.starting_after === "cus_2"
			? { data: [{ id: "cus_3", created: 1700000300 }], has_more: false }
			: {
					data: [{ id: "cus_1", created: 1700000100 }, { id: "cus_2", created: 1700000200 }],
					has_more: true,
				},
	);
	const state = memoryState();
	const config = { token: "sk_test", authType: "bearer", stream: "customers" };
	const first = await pull("stripe", config, state, "incremental");
	expect(first.rows.map((r) => r.id)).toEqual(["cus_1", "cus_2", "cus_3"]);
	expect(calls[0].query.limit).toBe("100");
	expect(calls[0].headers.authorization).toBe("Bearer sk_test");
	calls = [];
	await pull("stripe", config, state, "incremental");
	expect(calls[0].query.starting_after).toBeUndefined();
	await expect(pull("stripe", { ...config, stream: "nope" })).rejects.toThrow("unknown stream nope");
});

test("stripe walks newest first and a run cut short resumes instead of leaving a gap", async () => {
	const all = Array.from({ length: 6 }, (_, i) => ({ id: `ch_${6 - i}`, created: 1700000600 - i * 100 }));
	let extra: Array<{ id: string; created: number }> = [];
	route("GET /v1/charges", (c) => {
		const list = [...extra, ...all];
		const start = c.query.starting_after ? list.findIndex((r) => r.id === c.query.starting_after) + 1 : 0;
		const data = list.slice(start, start + 2);
		return { data, has_more: start + 2 < list.length };
	});
	const state = memoryState();
	const config = { token: "sk_test", authType: "bearer", stream: "charges", maxPages: 2 };
	const first = await pull("stripe", config, state, "incremental");
	expect(first.rows.map((r) => r.id)).toEqual(["ch_6", "ch_5", "ch_4", "ch_3"]);
	calls = [];
	const second = await pull("stripe", config, state, "incremental");
	expect(calls[0].query.starting_after).toBe("ch_3");
	expect(second.rows.map((r) => r.id).sort()).toEqual(["ch_1", "ch_2", "ch_3", "ch_4", "ch_5", "ch_6"]);
	extra = [{ id: "ch_7", created: 1700000700 }];
	calls = [];
	const third = await pull("stripe", config, state, "incremental");
	expect(calls[0].query.starting_after).toBeUndefined();
	expect(calls.length).toBe(2);
	expect(third.rows.map((r) => r.id)).toContain("ch_7");
	expect(third.rows.length).toBe(7);
});

test("shopify uses the access token header, link pagination and updated_at_min", async () => {
	route("GET /orders.json", (c) => {
		const headers = new Headers();
		if (!c.query.page_info) headers.set("link", `<${base}/orders.json?limit=250&page_info=abc>; rel="next"`);
		return Response.json(
			c.query.page_info
				? { orders: [{ id: 2, updated_at: "2024-12-02T00:00:00Z", total_price: "9.50" }] }
				: { orders: [{ id: 1, updated_at: "2024-12-01T00:00:00Z", total_price: "5.00" }] },
			{ headers },
		);
	});
	const state = memoryState();
	const config = { shop: "acme", token: "shpat", stream: "orders" };
	const first = await pull("shopify", config, state, "incremental");
	expect(first.rows.map((r) => r.id)).toEqual([1, 2]);
	expect(calls[0].headers["x-shopify-access-token"]).toBe("shpat");
	expect(calls[0].query).toMatchObject({ status: "any", limit: "250" });
	calls = [];
	await pull("shopify", config, state, "incremental");
	expect(calls[0].query.updated_at_min).toBe("2024-12-02T00:00:00.000Z");
});

test("servicenow pages with sysparm_offset and builds encoded queries", async () => {
	route("GET /api/now/table/incident", (c) => ({
		result:
			c.query.sysparm_offset === "0"
				? [{ sys_id: "a", number: "INC1", sys_updated_on: "2025-01-01 10:00:00" }]
				: [],
	}));
	const state = memoryState();
	const config = { instance: "dev1", username: "admin", password: "pw", stream: "incident", query: "active=true", authType: "basic" };
	const first = await pull("servicenow", config, state, "incremental");
	expect(first.rows[0].number).toBe("INC1");
	expect(calls[0].query.sysparm_query).toBe("active=true^ORDERBYsys_updated_on^ORDERBYsys_id");
	expect(calls[0].query.sysparm_limit).toBe("1000");
	expect(calls[0].headers.authorization).toBe(`Basic ${Buffer.from("admin:pw").toString("base64")}`);
	calls = [];
	await pull("servicenow", config, state, "incremental");
	expect(calls[0].query.sysparm_query).toBe("active=true^sys_updated_on>2025-01-01 10:00:00^ORDERBYsys_updated_on^ORDERBYsys_id");
	await expect(pull("servicenow", { ...config, table: "bad table" })).rejects.toThrow("invalid table name");
});

test("odata v4 follows nextLink and v2 reads d.results with sap client support", async () => {
	route("GET /Products", (c) =>
		c.query.$skiptoken
			? { value: [{ ID: 2, Name: "b", Modified: "2025-02-02T00:00:00Z" }] }
			: {
					value: [{ ID: 1, Name: "a", Modified: "2025-02-01T00:00:00Z" }],
					"@odata.nextLink": `${base}/Products?$skiptoken=2`,
				},
	);
	route("GET /A_SalesOrder", (c) =>
		c.query.$skiptoken
			? { d: { results: [{ SalesOrder: "2" }] } }
			: { d: { results: [{ SalesOrder: "1" }], __next: `${base}/A_SalesOrder?$skiptoken=2&sap-client=100` } },
	);
	const state = memoryState();
	const v4 = { serviceUrl: base, entitySet: "Products", authType: "none", modifiedField: "Modified", select: "ID,Name" };
	const first = await pull("odata", v4, state, "incremental");
	expect(first.rows.map((r) => r.ID)).toEqual([1, 2]);
	expect(calls[0].query).toMatchObject({ $select: "ID,Name", $orderby: "Modified asc", $top: "1000" });
	expect(calls[0].headers.prefer).toBe("odata.maxpagesize=1000");
	calls = [];
	const withFilter = { ...v4, filter: "Name ne 'z'" };
	const filterState = memoryState();
	await pull("odata", withFilter, filterState, "incremental");
	expect(calls[0].query.$filter).toBe("Name ne 'z'");
	calls = [];
	await pull("odata", withFilter, filterState, "incremental");
	expect(calls[0].query.$filter).toBe("(Name ne 'z') and (Modified gt 2025-02-02T00:00:00.000Z)");
	const sap = await pull("sap-odata", { serviceUrl: base, entitySet: "A_SalesOrder", sapClient: "100", username: "u", password: "p" });
	expect(sap.rows.length).toBe(2);
	const sapCall = calls.find((c) => c.path === "/A_SalesOrder");
	expect(sapCall?.query.$format).toBe("json");
	expect(sapCall?.query["sap-client"]).toBe("100");
});

test("graphql pages with a body cursor and raises query errors", async () => {
	route("POST /graphql", (c) => {
		const body = c.body as { query: string; variables: { after?: string; first?: number } };
		if (body.query.includes("broken")) return { errors: [{ message: "Cannot query field broken" }] };
		const after = body.variables.after;
		return after === "cur1"
			? { data: { issues: { nodes: [{ id: "2" }], pageInfo: { hasNextPage: false, endCursor: "cur2" } } } }
			: { data: { issues: { nodes: [{ id: "1" }], pageInfo: { hasNextPage: true, endCursor: "cur1" } } } };
	});
	const config = {
		endpointUrl: `${base}/graphql`,
		query: "query($after:String){issues(after:$after){nodes{id}pageInfo{hasNextPage endCursor}}}",
		variables: '{"first":1}',
		recordPath: "data.issues.nodes",
		cursorPath: "data.issues.pageInfo.endCursor",
		hasNextPath: "data.issues.pageInfo.hasNextPage",
		authType: "bearer",
		token: "gq",
	};
	const result = await runSource(spec("graphql"), { ...config, backoffMs: 1 });
	expect(result.rows.map((r) => r.id)).toEqual(["1", "2"]);
	expect((calls[0].body as { variables: { first: number } }).variables.first).toBe(1);
	expect(calls[0].headers.authorization).toBe("Bearer gq");
	await expect(runSource(spec("graphql"), { ...config, query: "{ broken }" })).rejects.toThrow("Cannot query field broken");
});

test("sharepoint lists items with fields expanded and onedrive walks folders", async () => {
	route("POST /token", () => ({ access_token: "ms-acc", expires_in: 3599 }));
	route("GET /v1.0/sites/s1/lists/l1/items", (c) =>
		c.query.$skip
			? { value: [{ id: "2", lastModifiedDateTime: "2025-03-02T00:00:00Z", fields: { Title: "B" } }] }
			: {
					value: [{ id: "1", lastModifiedDateTime: "2025-03-01T00:00:00Z", fields: { Title: "A", Amount: 4 } }],
					"@odata.nextLink": `${base}/v1.0/sites/s1/lists/l1/items?$skip=1`,
				},
	);
	route("GET /v1.0/me/drive/root:/Reports/2025:/children", () => ({
		value: [
			{ id: "f1", name: "a.xlsx", size: 10, lastModifiedDateTime: "2025-03-01T00:00:00Z" },
			{ id: "f2", name: "b.xlsx", size: 20, lastModifiedDateTime: "2025-03-09T00:00:00Z" },
		],
	}));
	const auth = { authType: "oauth2-client-credentials", clientId: "c", clientSecret: "s", tokenUrl: `${base}/token` };
	const items = await pull("sharepoint", { ...auth, siteId: "s1", listId: "l1", stream: "items" });
	expect(items.rows).toEqual([
		{ id: "1", lastModifiedDateTime: "2025-03-01T00:00:00Z", Title: "A", Amount: 4 },
		{ id: "2", lastModifiedDateTime: "2025-03-02T00:00:00Z", Title: "B" },
	]);
	expect(calls[1].query.expand).toBe("fields");
	expect(calls[1].headers.authorization).toBe("Bearer ms-acc");
	const state = memoryState();
	const cfg = { ...auth, folderPath: "/Reports/2025/", stream: "files" };
	await pull("onedrive", cfg, state, "incremental");
	const second = await pull("onedrive", cfg, state, "incremental");
	expect(second.rows.map((r) => r.id)).toEqual(["f1", "f2"]);
	await expect(pull("sharepoint", { ...auth, stream: "lists" })).rejects.toThrow("config.siteId is required");
});

test("every source reports an unknown stream by listing the valid ones", async () => {
	for (const s of sources) {
		if (["graphql", "odata", "sap-odata", "rest-template", "servicenow", "salesforce"].includes(s.id)) continue;
		const config: Record<string, unknown> = {
			baseUrl: base,
			stream: "definitely_not_a_stream",
			authType: s.auth.modes.includes("bearer") ? "bearer" : s.auth.default,
			token: "t",
			shop: "a",
			subdomain: "a",
			domain: "a",
			owner: "o",
			repo: "r",
			projectId: "1",
			baseId: "b",
			spreadsheetId: "s",
			siteId: "s",
			email: "e",
			workspace: "w",
			dc: "us1",
			accountSid: "AC",
			siteUrl: base,
			tenantId: "t",
			realmId: "r",
			account: "a",
			host: "h.example.com",
			tenant: "t",
			propertyId: "1",
			customerId: "1",
			developerToken: "d",
			accountId: "a",
			appKey: "k",
			apiKey: "k",
			secretKey: "s",
			munchkinId: "1-A-1",
			endpoint: "e.example.com",
			company: "c",
			organization: "o",
		};
		const error = await runSource(s as SourceSpec, config).catch((e: Error) => e);
		expect((error as Error).message).toContain("unknown stream");
	}
});

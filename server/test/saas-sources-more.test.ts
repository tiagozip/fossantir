import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { memoryState, runSource } from "../lib/saas-engine";
import { forgetTokens } from "../lib/saas-oauth";
import { sourceById } from "../lib/saas-registry";
import { startMock } from "./saas-mock";

const mock = startMock();

beforeAll(() => {
	process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
});

afterAll(() => {
	mock.stop();
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
});

beforeEach(() => {
	mock.reset();
	forgetTokens();
});

const pull = (
	id: string,
	config: Record<string, unknown>,
	state = memoryState(),
	incremental = false,
) => {
	const spec = sourceById(id);
	if (!spec) throw new Error(`no source ${id}`);
	return runSource(
		spec,
		{ baseUrl: mock.base, backoffMs: 1, requestsPerSecond: 0, ...config },
		{ state, mode: incremental ? "incremental" : undefined },
	);
};

test("linear pages issues through graphql and filters by updatedAt", async () => {
	mock.route("POST /graphql", (c) => {
		const body = c.body as { query: string; variables: { after?: string; filter?: unknown } };
		return body.variables.after === "c1"
			? { data: { issues: { nodes: [{ id: "i2", state: { name: "Done" }, updatedAt: "2025-04-02T00:00:00.000Z" }], pageInfo: { hasNextPage: false, endCursor: null } } } }
			: { data: { issues: { nodes: [{ id: "i1", state: { name: "Todo" }, updatedAt: "2025-04-01T00:00:00.000Z" }], pageInfo: { hasNextPage: true, endCursor: "c1" } } } };
	});
	const state = memoryState();
	const config = { token: "lin_api_x", stream: "issues" };
	const first = await pull("linear", config, state, true);
	expect(first.rows.map((r) => r.id)).toEqual(["i1", "i2"]);
	expect(first.rows[0].state_name).toBe("Todo");
	expect(mock.calls[0].headers.authorization).toBe("lin_api_x");
	expect((mock.calls[0].body as { query: string }).query).toContain("IssueFilter");
	mock.calls = [];
	await pull("linear", config, state, true);
	expect((mock.calls[0].body as { variables: { filter: { updatedAt: { gt: string } } } }).variables.filter.updatedAt.gt).toBe("2025-04-02T00:00:00.000Z");
	mock.route("POST /graphql", () => ({ errors: [{ message: "Authentication required" }] }));
	await expect(pull("linear", config)).rejects.toThrow("Authentication required");
});

test("asana pages with next_page offset and passes modified_since", async () => {
	mock.route("GET /tasks", (c) =>
		c.query.offset
			? { data: [{ gid: "2", name: "b", modified_at: "2025-05-02T00:00:00.000Z" }], next_page: null }
			: { data: [{ gid: "1", name: "a", modified_at: "2025-05-01T00:00:00.000Z" }], next_page: { offset: "eyJ0" } },
	);
	const state = memoryState();
	const config = { token: "asana", authType: "bearer", stream: "tasks", project: "99" };
	const first = await pull("asana", config, state, true);
	expect(first.rows.map((r) => r.gid)).toEqual(["1", "2"]);
	expect(mock.calls[0].query).toMatchObject({ project: "99", limit: "100" });
	mock.calls = [];
	await pull("asana", config, state, true);
	expect(mock.calls[0].query.modified_since).toBe("2025-05-02T00:00:00.000Z");
});

test("pagerduty uses the token auth header and stops on more false", async () => {
	mock.route("GET /incidents", (c) =>
		c.query.offset === "0"
			? { incidents: [{ id: "P1", created_at: "2025-06-01T00:00:00Z" }], more: true }
			: { incidents: [{ id: "P2", created_at: "2025-06-02T00:00:00Z" }], more: false },
	);
	const result = await pull("pagerduty", { token: "pd", stream: "incidents" });
	expect(result.rows.map((r) => r.id)).toEqual(["P1", "P2"]);
	expect(mock.calls[0].headers.authorization).toBe("Token token=pd");
	expect(mock.calls[0].headers.accept).toBe("application/vnd.pagerduty+json;version=2");
});

test("intercom reads cursors from pages.next.starting_after", async () => {
	mock.route("GET /contacts", (c) =>
		c.query.starting_after
			? { data: [{ id: "c2" }], pages: {} }
			: { data: [{ id: "c1" }], pages: { next: { page: 2, starting_after: "WzE3" } } },
	);
	const result = await pull("intercom", { token: "ic", authType: "bearer", stream: "contacts" });
	expect(result.rows.map((r) => r.id)).toEqual(["c1", "c2"]);
	expect(mock.calls[0].headers["intercom-version"]).toBe("2.11");
	expect(mock.calls[0].query.per_page).toBe("150");
});

test("pipedrive sends the api token in the query and pages with next_start", async () => {
	mock.route("GET /deals", (c) =>
		c.query.start === "2"
			? { data: [{ id: 3 }], additional_data: { pagination: { more_items_in_collection: false } } }
			: { data: [{ id: 1 }, { id: 2 }], additional_data: { pagination: { more_items_in_collection: true, next_start: 2 } } },
	);
	const result = await pull("pipedrive", { token: "pdk", stream: "deals" });
	expect(result.rows.map((r) => r.id)).toEqual([1, 2, 3]);
	expect(mock.calls[0].query.api_token).toBe("pdk");
});

test("okta follows link headers and sends the ssws scheme", async () => {
	mock.route("GET /api/v1/users", (c) => {
		const headers = new Headers();
		if (!c.query.after) headers.set("link", `<${mock.base}/api/v1/users?after=x&limit=200>; rel="next"`);
		return Response.json([{ id: c.query.after ? "u2" : "u1" }], { headers });
	});
	const result = await pull("okta", { domain: "acme", token: "okta", stream: "users" });
	expect(result.rows.map((r) => r.id)).toEqual(["u1", "u2"]);
	expect(mock.calls[0].headers.authorization).toBe("SSWS okta");
});

test("mailchimp uses basic auth with the key and offset count paging", async () => {
	mock.route("GET /lists", () => ({ lists: [{ id: "l1", name: "News" }], total_items: 1 }));
	const result = await pull("mailchimp", { dc: "us1", token: "key-us1", stream: "lists" });
	expect(result.rows[0].name).toBe("News");
	expect(mock.calls[0].headers.authorization).toBe(`Basic ${Buffer.from("fossantir:key-us1").toString("base64")}`);
	expect(mock.calls[0].query.count).toBe("500");
});

test("twilio follows next_page_uri with basic account auth", async () => {
	mock.route("GET /2010-04-01/Accounts/AC1/Messages.json", (c) =>
		c.query.Page === "1"
			? { messages: [{ sid: "SM2" }], next_page_uri: null }
			: { messages: [{ sid: "SM1" }], next_page_uri: "/2010-04-01/Accounts/AC1/Messages.json?PageSize=1000&Page=1" },
	);
	const result = await pull("twilio", { accountSid: "AC1", token: "tw", stream: "messages" });
	expect(result.rows.map((r) => r.sid)).toEqual(["SM1", "SM2"]);
	expect(mock.calls[0].headers.authorization).toBe(`Basic ${Buffer.from("AC1:tw").toString("base64")}`);
});

test("sentry stops when the link header says results false", async () => {
	mock.route("GET /projects/", (c) => {
		const headers = new Headers();
		headers.set(
			"link",
			c.query.cursor
				? `<${mock.base}/projects/?cursor=2>; rel="next"; results="false"; cursor="2"`
				: `<${mock.base}/projects/?cursor=1>; rel="next"; results="true"; cursor="1"`,
		);
		return Response.json([{ id: c.query.cursor ? "p2" : "p1" }], { headers });
	});
	const result = await pull("sentry", { token: "sn", authType: "bearer", stream: "projects" });
	expect(result.rows.map((r) => r.id)).toEqual(["p1", "p2"]);
	expect(result.pages).toBe(2);
});

test("freshdesk authenticates with the key and an x password and pages by page number", async () => {
	mock.route("GET /tickets", (c) => (c.query.page === "1" ? [{ id: 1, updated_at: "2025-07-01T00:00:00Z" }, { id: 2, updated_at: "2025-07-02T00:00:00Z" }] : []));
	const state = memoryState();
	const first = await pull("freshdesk", { domain: "x", token: "fdkey", stream: "tickets" }, state, true);
	expect(first.rows.length).toBe(2);
	expect(mock.calls[0].headers.authorization).toBe(`Basic ${Buffer.from("fdkey:X").toString("base64")}`);
	expect(mock.calls[0].query.updated_since).toBe("1970-01-01T00:00:00.000Z");
});

test("confluence follows the relative next link", async () => {
	mock.route("GET /api/v2/pages", (c) =>
		c.query.cursor
			? { results: [{ id: "2" }], _links: {} }
			: { results: [{ id: "1" }], _links: { next: "/api/v2/pages?cursor=abc&limit=250" } },
	);
	const result = await pull("confluence", { domain: "acme", email: "a@x.io", token: "t", stream: "pages" });
	expect(result.rows.map((r) => r.id)).toEqual(["1", "2"]);
});

test("bitbucket follows next and builds a modified filter", async () => {
	mock.route("GET /repositories/ws", (c) =>
		c.query.page
			? { values: [{ uuid: "{2}", updated_on: "2025-08-02T00:00:00Z" }] }
			: { values: [{ uuid: "{1}", updated_on: "2025-08-01T00:00:00Z" }], next: `${mock.base}/repositories/ws?page=2` },
	);
	const state = memoryState();
	const config = { workspace: "ws", username: "me", password: "app", stream: "repositories" };
	const first = await pull("bitbucket", config, state, true);
	expect(first.rows.length).toBe(2);
	mock.calls = [];
	await pull("bitbucket", config, state, true);
	expect(mock.calls[0].query.q).toBe("updated_on > 2025-08-02T00:00:00.000Z");
});

test("clickup stops on last_page and woocommerce pages by number", async () => {
	mock.route("GET /list/L1/task", (c) =>
		c.query.page === "1"
			? { tasks: [{ id: "t2", date_updated: "1700000200000" }], last_page: true }
			: { tasks: [{ id: "t1", date_updated: "1700000100000" }], last_page: false },
	);
	const tasks = await pull("clickup", { token: "pk_x", listId: "L1", stream: "tasks" });
	expect(tasks.rows.map((r) => r.id)).toEqual(["t1", "t2"]);
	expect(mock.calls[0].headers.authorization).toBe("pk_x");
	mock.route("GET /orders", (c) => (c.query.page === "1" ? [{ id: 1, date_modified_gmt: "2025-09-01T00:00:00" }, { id: 2, date_modified_gmt: "2025-09-02T00:00:00" }] : []));
	const orders = await pull("woocommerce", { siteUrl: mock.base, username: "ck", password: "cs", stream: "orders", baseUrl: mock.base });
	expect(orders.rows.length).toBe(2);
	expect(mock.calls.at(-1)?.query).toMatchObject({ per_page: "100", orderby: "modified", order: "asc" });
});

test("every extra source rejects an unknown stream", async () => {
	for (const id of ["linear", "asana", "pagerduty", "intercom", "pipedrive", "okta", "mailchimp", "twilio", "sentry", "freshdesk", "confluence", "bitbucket", "clickup", "woocommerce"]) {
		const error = await pull(id, { stream: "nope", token: "t", domain: "d", dc: "us1", accountSid: "AC", workspace: "w", siteUrl: mock.base }).catch((e: Error) => e);
		expect((error as Error).message).toContain("unknown stream nope");
	}
});

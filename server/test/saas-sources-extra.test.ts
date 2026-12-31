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
		{ baseUrl: mock.base, backoffMs: 1, requestsPerSecond: 0, authType: "bearer", token: "tok", ...config },
		{ state, mode: incremental ? "incremental" : undefined },
	);
};

const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;

test("zoho crm sends the zoho token prefix, asks for fields and filters by Modified_Time", async () => {
	mock.route("GET /Leads", () => ({
		data: [
			{ id: "1", Last_Name: "a", Modified_Time: "2025-03-01T10:00:00+00:00" },
			{ id: "2", Last_Name: "b", Modified_Time: "2025-03-02T10:00:00+00:00" },
		],
	}));
	const state = memoryState();
	const config = { stream: "Leads" };
	const first = await pull("zoho-crm", config, state, true);
	expect(first.rows.map((r) => r.id)).toEqual(["1", "2"]);
	expect(mock.calls[0].headers.authorization).toBe("Zoho-oauthtoken tok");
	expect(mock.calls[0].query.fields).toContain("Modified_Time");
	expect(mock.calls[0].query.sort_by).toBe("Modified_Time");
	mock.calls.length = 0;
	mock.route("GET /Leads", () => ({
		data: [
			{ id: "2", Last_Name: "b", Modified_Time: "2025-03-02T10:00:00+00:00" },
			{ id: "3", Last_Name: "c", Modified_Time: "2025-03-03T10:00:00+00:00" },
		],
	}));
	const second = await pull("zoho-crm", config, state, true);
	expect(second.rows.map((r) => r.id).sort()).toEqual(["1", "2", "3"]);
	await expect(pull("zoho-crm", { stream: "Nope" })).rejects.toThrow("unknown stream Nope");
});

test("quickbooks pages through a query with startposition and filters by last updated", async () => {
	mock.route("GET /query", (c) => ({
		QueryResponse: {
			Customer: c.query.query.includes("startposition 1 ")
				? [{ Id: "1", DisplayName: "a", MetaData: { LastUpdatedTime: "2025-03-01T10:00:00.000Z" } }]
				: [],
		},
	}));
	const state = memoryState();
	const config = { realmId: "9130", stream: "Customer" };
	const first = await pull("quickbooks", config, state, true);
	expect(first.rows[0].DisplayName).toBe("a");
	expect(first.rows[0].MetaData_LastUpdatedTime).toBe("2025-03-01T10:00:00.000Z");
	expect(mock.calls[0].query.query).toBe(
		"select * from Customer order by MetaData.LastUpdatedTime startposition 1 maxresults 1000",
	);
	expect(mock.calls[0].query.minorversion).toBe("75");
	mock.calls.length = 0;
	await pull("quickbooks", config, state, true);
	expect(mock.calls[0].query.query).toContain("where MetaData.LastUpdatedTime > '2025-03-01T10:00:00.000Z'");
});

test("quickbooks asks for the next position when a page is full", async () => {
	mock.route("GET /query", (c) => ({
		QueryResponse: {
			Item: c.query.query.includes("startposition 1 ")
				? Array.from({ length: 1000 }, (_, i) => ({ Id: String(i) }))
				: [{ Id: "last" }],
		},
	}));
	const result = await pull("quickbooks", { realmId: "1", stream: "Item" });
	expect(result.rows.length).toBe(1001);
	expect(mock.calls[1].query.query).toContain("startposition 1001 maxresults 1000");
});

test("xero sends the tenant header and pages with pageSize", async () => {
	mock.route("GET /Invoices", () => ({ Invoices: [{ InvoiceID: "i1", Total: 10 }, { InvoiceID: "i2", Total: 20 }] }));
	mock.route("GET /Accounts", () => ({ Accounts: [{ AccountID: "a1", Code: "200" }] }));
	const invoices = await pull("xero", { tenantId: "t-1", stream: "Invoices" });
	expect(invoices.rows.length).toBe(2);
	expect(mock.calls[0].headers["xero-tenant-id"]).toBe("t-1");
	expect(mock.calls[0].query.pageSize).toBe("100");
	expect(mock.calls[0].query.page).toBe("1");
	mock.calls.length = 0;
	const accounts = await pull("xero", { tenantId: "t-1", stream: "Accounts" });
	expect(accounts.rows[0].Code).toBe("200");
	expect(mock.calls[0].query.page).toBeUndefined();
});

test("netsuite runs suiteql with the transient preference and drops links", async () => {
	mock.route("POST /query/v1/suiteql", (c) => ({
		items: c.query.offset === "0" ? Array.from({ length: 1000 }, (_, i) => ({ id: String(i), links: [] })) : [{ id: "x", links: [] }],
		hasMore: c.query.offset === "0",
	}));
	const result = await pull("netsuite", { account: "123", stream: "suiteql", query: "select id from customer" });
	expect(result.rows.length).toBe(1001);
	expect(result.rows[0].links).toBeUndefined();
	expect(mock.calls[0].headers.prefer).toBe("transient");
	expect((mock.calls[0].body as { q: string }).q).toBe("select id from customer");
	expect(mock.calls[1].query.offset).toBe("1000");
	await expect(pull("netsuite", { account: "123", stream: "suiteql" })).rejects.toThrow("config.query is required");
});

test("workday reads a custom report as csv and as xml", async () => {
	mock.route("GET /service/customreport2/acme/owner/people", (c) =>
		c.query.format === "csv"
			? new Response("Name,Team\nAnn,Data\nBob,Ops\n", { headers: { "content-type": "text/csv" } })
			: new Response(
					`<wd:Report_Data xmlns:wd="urn:x"><wd:Report_Entry><wd:Name>Ann</wd:Name></wd:Report_Entry><wd:Report_Entry><wd:Name>Bob</wd:Name></wd:Report_Entry></wd:Report_Data>`,
					{ headers: { "content-type": "application/xml" } },
				),
	);
	const config = { host: "h", tenant: "acme", reportOwner: "owner", reportName: "people", stream: "report", authType: "basic", username: "isu", password: "pw" };
	const csv = await pull("workday", { ...config, reportFormat: "csv" });
	expect(csv.rows).toEqual([{ Name: "Ann", Team: "Data" }, { Name: "Bob", Team: "Ops" }]);
	expect(mock.calls[0].headers.authorization).toBe(basic("isu", "pw"));
	const xml = await pull("workday", { ...config, reportFormat: "xml" });
	expect(xml.rows.map((r) => r.Name)).toEqual(["Ann", "Bob"]);
	await expect(pull("workday", { ...config, reportFormat: "pdf" })).rejects.toThrow("json, csv or xml");
});

test("workday lists workers with offset paging", async () => {
	mock.route("GET /api/staffing/v6/acme/workers", () => ({ data: [{ id: "w1", descriptor: "Ann" }], total: 1 }));
	const result = await pull("workday", { host: "h", tenant: "acme", stream: "workers" });
	expect(result.rows[0].descriptor).toBe("Ann");
	expect(mock.calls[0].query.limit).toBe("100");
});

test("google analytics turns report rows into columns and pages with an offset in the body", async () => {
	mock.route("POST /v1beta/properties/42:runReport", (c) => {
		const offset = (c.body as { offset: number }).offset;
		return {
			dimensionHeaders: [{ name: "date" }],
			metricHeaders: [{ name: "sessions" }],
			rows: offset === 0 ? [{ dimensionValues: [{ value: "20250301" }], metricValues: [{ value: "12" }] }] : [],
		};
	});
	const result = await pull("google-analytics", { propertyId: "42", stream: "report", metrics: "sessions", dimensions: "date" });
	expect(result.rows).toEqual([{ date: "20250301", sessions: 12 }]);
	const body = mock.calls[0].body as { dateRanges: { startDate: string }[]; limit: number };
	expect(body.dateRanges[0].startDate).toBe("30daysAgo");
	expect(body.limit).toBe(10000);
});

test("google analytics lists dimensions from the property metadata", async () => {
	mock.route("GET /v1beta/properties/42/metadata", () => ({ dimensions: [{ apiName: "city", uiName: "City" }], metrics: [] }));
	const result = await pull("google-analytics", { propertyId: "42", stream: "dimensions" });
	expect(result.rows[0].apiName).toBe("city");
});

test("google ads posts gaql with the developer token and follows nextPageToken in the body", async () => {
	mock.route("POST /v20/customers/123/googleAds:search", (c) =>
		(c.body as { pageToken?: string }).pageToken === "p2"
			? { results: [{ campaign: { id: "2", name: "b" } }] }
			: { results: [{ campaign: { id: "1", name: "a" } }], nextPageToken: "p2" },
	);
	const result = await pull("google-ads", { customerId: "123", developerToken: "dev", loginCustomerId: "999", stream: "campaigns" });
	expect(result.rows.map((r) => r.campaign_id)).toEqual(["1", "2"]);
	expect(mock.calls[0].headers["developer-token"]).toBe("dev");
	expect(mock.calls[0].headers["login-customer-id"]).toBe("999");
	expect((mock.calls[0].body as { query: string }).query).toContain("FROM campaign");
	await expect(pull("google-ads", { customerId: "123", developerToken: "dev", stream: "query" })).rejects.toThrow("config.query is required");
});

test("meta ads sends the token in the query, follows paging.next and filters by updated_time", async () => {
	mock.route("GET /act_55/campaigns", (c) =>
		c.query.after === "x"
			? { data: [{ id: "2", updated_time: "2025-03-02T10:00:00+0000" }] }
			: { data: [{ id: "1", updated_time: "2025-03-01T10:00:00+0000" }], paging: { next: `${mock.base}/act_55/campaigns?after=x` } },
	);
	const state = memoryState();
	const config = { accountId: "55", stream: "campaigns", authType: "api-key" };
	const first = await pull("meta-ads", config, state, true);
	expect(first.rows.map((r) => r.id)).toEqual(["1", "2"]);
	expect(mock.calls[0].query.access_token).toBe("tok");
	mock.calls.length = 0;
	await pull("meta-ads", config, state, true);
	const filter = JSON.parse(mock.calls[0].query.filtering) as { field: string; value: number }[];
	expect(filter[0].field).toBe("updated_time");
	expect(filter[0].value).toBe(Math.floor(Date.parse("2025-03-02T10:00:00Z") / 1000));
});

test("meta ads insights uses the level and date preset", async () => {
	mock.route("GET /act_55/insights", () => ({ data: [{ campaign_id: "1", spend: "3.2", date_start: "2025-03-01" }] }));
	const result = await pull("meta-ads", { accountId: "act_55", stream: "insights", level: "ad", datePreset: "yesterday" });
	expect(result.rows[0].campaign_id).toBe("1");
	expect(mock.calls[0].query.level).toBe("ad");
	expect(mock.calls[0].query.date_preset).toBe("yesterday");
});

test("mixpanel exports ndjson events with their properties as columns", async () => {
	mock.route("GET /api/2.0/export", () =>
		new Response(
			[
				JSON.stringify({ event: "signup", properties: { $insert_id: "a", time: 1740823200, plan: "pro" } }),
				JSON.stringify({ event: "login", properties: { $insert_id: "b", time: 1740826800, plan: "free" } }),
			].join("\n"),
			{ headers: { "content-type": "text/plain" } },
		),
	);
	const state = memoryState();
	const config = { authType: "basic", username: "sa", password: "secret", fromDate: "2025-03-01", toDate: "2025-03-02" };
	const first = await pull("mixpanel", config, state, true);
	expect(first.rows.map((r) => `${r.event}:${r.plan}`)).toEqual(["signup:pro", "login:free"]);
	expect(mock.calls[0].headers.authorization).toBe(basic("sa", "secret"));
	expect(mock.calls[0].query.from_date).toBe("2025-03-01");
	mock.calls.length = 0;
	await pull("mixpanel", config, state, true);
	expect(mock.calls[0].query.from_date).toBe("2025-03-01");
});

test("segment pages with a cursor and reads the nested list", async () => {
	mock.route("GET /sources", (c) =>
		c.query["pagination.cursor"] === "n2"
			? { data: { sources: [{ id: "s2" }], pagination: {} } }
			: { data: { sources: [{ id: "s1" }], pagination: { next: "n2" } } },
	);
	const result = await pull("segment", { stream: "sources" });
	expect(result.rows.map((r) => r.id)).toEqual(["s1", "s2"]);
	expect(mock.calls[0].query["pagination.count"]).toBe("200");
});

test("amplitude uses the api key and secret key as basic auth", async () => {
	mock.route("GET /api/3/cohorts", () => ({ cohorts: [{ id: "c1", name: "power users", size: 40 }] }));
	const result = await pull("amplitude", { stream: "cohorts", authType: "basic", apiKey: "k", secretKey: "s" });
	expect(result.rows[0].size).toBe(40);
	expect(mock.calls[0].headers.authorization).toBe(basic("k", "s"));
});

test("datadog sends both keys and flattens json api attributes", async () => {
	mock.route("GET /api/v2/incidents", () => ({ data: [{ id: "i1", type: "incidents", attributes: { title: "db down", severity: "SEV-2" } }] }));
	mock.route("GET /api/v1/monitor", () => [{ id: 7, name: "cpu" }]);
	const incidents = await pull("datadog", { appKey: "app", authType: "api-key", token: "api", stream: "incidents" });
	expect(incidents.rows[0]).toMatchObject({ id: "i1", title: "db down", severity: "SEV-2" });
	expect(mock.calls[0].headers["dd-api-key"]).toBe("api");
	expect(mock.calls[0].headers["dd-application-key"]).toBe("app");
	expect(mock.calls[0].query["page[size]"]).toBe("100");
	const monitors = await pull("datadog", { appKey: "app", authType: "api-key", token: "api", stream: "monitors" });
	expect(monitors.rows[0].name).toBe("cpu");
});

test("snowflake reads every partition and converts types from the row type", async () => {
	mock.route("POST /api/v2/statements", () => ({
		code: "090001",
		statementHandle: "h1",
		resultSetMetaData: {
			rowType: [{ name: "ID", type: "fixed" }, { name: "NAME", type: "text" }, { name: "OK", type: "boolean" }],
			partitionInfo: [{}, {}],
		},
		data: [["1", "ann", "true"]],
	}));
	mock.route("GET /api/v2/statements/h1", () => ({ data: [["2", null, "false"]] }));
	const result = await pull("snowflake-rest", {
		account: "xy",
		stream: "query",
		statement: "select 1",
		warehouse: "wh",
		tokenType: "KEYPAIR_JWT",
	});
	expect(result.rows).toEqual([{ ID: 1, NAME: "ann", OK: true }, { ID: 2, NAME: null, OK: false }]);
	expect(mock.calls[1].query.partition).toBe("1");
	expect(mock.calls[0].headers["x-snowflake-authorization-token-type"]).toBe("KEYPAIR_JWT");
	expect((mock.calls[0].body as { warehouse: string }).warehouse).toBe("wh");
	expect(mock.calls[1].method).toBe("GET");
});

test("snowflake fails when the statement is still running", async () => {
	mock.route("POST /api/v2/statements", () => ({ code: "333334", message: "Asynchronous execution in progress." }));
	await expect(pull("snowflake-rest", { account: "xy", stream: "query", statement: "select 1" })).rejects.toThrow(
		"Asynchronous execution in progress",
	);
});

test("box lists folder items and follows the event stream position", async () => {
	mock.route("GET /folders/0/items", () => ({ entries: [{ id: "f1", type: "file", name: "a.txt" }], total_count: 1 }));
	mock.route("GET /events", (c) =>
		c.query.stream_position === "p1"
			? { entries: [], next_stream_position: "p1" }
			: { entries: [{ event_id: "e1", event_type: "UPLOAD" }], next_stream_position: "p1" },
	);
	const items = await pull("box", { stream: "items" });
	expect(items.rows[0].name).toBe("a.txt");
	const events = await pull("box", { stream: "events" });
	expect(events.rows.map((r) => r.event_id)).toEqual(["e1"]);
});

test("box client credentials send the subject in the token request", async () => {
	mock.route("POST /oauth2/token", () => ({ access_token: "boxtok", expires_in: 3600 }));
	mock.route("GET /users", () => ({ entries: [{ id: "u1" }] }));
	await pull("box", {
		stream: "users",
		authType: "oauth2-client-credentials",
		clientId: "c",
		clientSecret: "s",
		subjectId: "777",
		tokenUrl: `${mock.base}/oauth2/token`,
	});
	const form = String(mock.calls[0].body);
	expect(form).toContain("box_subject_type=enterprise");
	expect(form).toContain("box_subject_id=777");
	expect(mock.calls[1].headers.authorization).toBe("Bearer boxtok");
});

test("dropbox continues a folder listing with the cursor in a post body", async () => {
	mock.route("POST /files/list_folder", () => ({
		entries: [{ id: "id:1", name: "a", server_modified: "2025-03-01T00:00:00Z" }],
		has_more: true,
		cursor: "cur1",
	}));
	mock.route("POST /2/files/list_folder/continue", () => ({
		entries: [{ id: "id:2", name: "b", server_modified: "2025-03-02T00:00:00Z" }],
		has_more: false,
		cursor: "cur2",
	}));
	const result = await pull("dropbox", { stream: "files", path: "/docs" });
	expect(result.rows.map((r) => r.id)).toEqual(["id:1", "id:2"]);
	expect((mock.calls[0].body as { path: string }).path).toBe("/docs");
	expect((mock.calls[1].body as { cursor: string }).cursor).toBe("cur1");
});

test("dropbox shared links page with a body cursor", async () => {
	mock.route("POST /sharing/list_shared_links", (c) =>
		(c.body as { cursor?: string }).cursor
			? { links: [{ url: "u2" }], has_more: false }
			: { links: [{ url: "u1" }], has_more: true, cursor: "c1" },
	);
	const result = await pull("dropbox", { stream: "shared_links" });
	expect(result.rows.map((r) => r.url)).toEqual(["u1", "u2"]);
});

test("google drive pages with pageToken and filters by modifiedTime", async () => {
	mock.route("GET /files", (c) =>
		c.query.pageToken === "t2"
			? { files: [{ id: "f2", name: "b", modifiedTime: "2025-03-02T00:00:00.000Z" }] }
			: { files: [{ id: "f1", name: "a", modifiedTime: "2025-03-01T00:00:00.000Z" }], nextPageToken: "t2" },
	);
	const state = memoryState();
	const first = await pull("google-drive", { stream: "files", query: "trashed = false" }, state, true);
	expect(first.rows.map((r) => r.id)).toEqual(["f1", "f2"]);
	expect(mock.calls[0].query.q).toBe("trashed = false");
	mock.calls.length = 0;
	await pull("google-drive", { stream: "files", query: "trashed = false" }, state, true);
	expect(mock.calls[0].query.q).toBe("trashed = false and modifiedTime > '2025-03-02T00:00:00.000Z'");
});

test("dynamics follows odata next links and filters by modifiedon", async () => {
	mock.route("GET /accounts", (c) =>
		c.query.$skiptoken
			? { value: [{ accountid: "a2", modifiedon: "2025-03-02T00:00:00Z", "@odata.etag": "w/2" }] }
			: {
					value: [{ accountid: "a1", modifiedon: "2025-03-01T00:00:00Z", "@odata.etag": "w/1" }],
					"@odata.nextLink": `${mock.base}/accounts?$skiptoken=abc`,
				},
	);
	const state = memoryState();
	const first = await pull("dynamics-365", { host: "x.crm.dynamics.com", stream: "accounts" }, state, true);
	expect(first.rows.length).toBe(2);
	expect(first.rows[0]["@odata.etag"]).toBeUndefined();
	expect(mock.calls[0].headers.prefer).toContain("odata.maxpagesize=5000");
	mock.calls.length = 0;
	const second = await pull("dynamics-365", { host: "x.crm.dynamics.com", stream: "accounts" }, state, true);
	expect(mock.calls[0].query.$filter).toBe("modifiedon gt 2025-03-02T00:00:00.000Z");
	expect(second.rows.length).toBe(2);
});

test("marketo pages assets by offset, tokens for lists and raises api errors", async () => {
	mock.route("GET /asset/v1/emails.json", () => ({ success: true, result: [{ id: 1, name: "welcome" }] }));
	mock.route("GET /v1/lists.json", (c) =>
		c.query.nextPageToken === "n2"
			? { success: true, result: [{ id: 2 }] }
			: { success: true, result: [{ id: 1 }], moreResult: true, nextPageToken: "n2" },
	);
	mock.route("GET /v1/leads.json", () => ({ success: false, errors: [{ code: "601", message: "Access token invalid" }] }));
	const emails = await pull("marketo", { munchkinId: "1-A-1", stream: "emails" });
	expect(emails.rows[0].name).toBe("welcome");
	expect(mock.calls[0].query.maxReturn).toBe("200");
	const lists = await pull("marketo", { munchkinId: "1-A-1", stream: "lists" });
	expect(lists.rows.map((r) => r.id)).toEqual([1, 2]);
	await expect(pull("marketo", { munchkinId: "1-A-1", stream: "leads", filterValues: "a@b.c" })).rejects.toThrow("Access token invalid");
});

test("braze starts paging at zero and filters campaigns by last edit", async () => {
	mock.route("GET /campaigns/list", () => ({ campaigns: [{ id: "c1", name: "welcome", last_edited: "2025-03-01T00:00:00Z" }] }));
	const state = memoryState();
	const config = { endpoint: "rest.iad-01.braze.com", stream: "campaigns" };
	const first = await pull("braze", config, state, true);
	expect(first.rows[0].name).toBe("welcome");
	expect(mock.calls[0].query.page).toBe("0");
	mock.calls.length = 0;
	await pull("braze", config, state, true);
	expect(mock.calls[0].query["last_edit.time[gt]"]).toBe("2025-03-01T00:00:00.000Z");
});

test("klaviyo flattens attributes, follows links.next and sends its api key header", async () => {
	mock.route("GET /profiles", (c) =>
		c.query["page[cursor]"] === "n"
			? { data: [{ id: "p2", type: "profile", attributes: { email: "b@x.io", updated: "2025-03-02T00:00:00+00:00" } }] }
			: {
					data: [{ id: "p1", type: "profile", attributes: { email: "a@x.io", updated: "2025-03-01T00:00:00+00:00", location: { city: "Oslo" } } }],
					links: { next: `${mock.base}/profiles?page%5Bcursor%5D=n` },
				},
	);
	const state = memoryState();
	const config = { stream: "profiles", authType: "api-key" };
	const first = await pull("klaviyo", config, state, true);
	expect(first.rows.map((r) => r.email)).toEqual(["a@x.io", "b@x.io"]);
	expect(first.rows[0].location_city).toBe("Oslo");
	expect(mock.calls[0].headers.authorization).toBe("Klaviyo-API-Key tok");
	expect(mock.calls[0].headers.revision).toBe("2024-10-15");
	mock.calls.length = 0;
	await pull("klaviyo", config, state, true);
	expect(mock.calls[0].query.filter).toBe("greater-than(updated,2025-03-02T00:00:00.000Z)");
});

test("greenhouse uses an empty basic password, link paging and updated_after", async () => {
	mock.route("GET /candidates", (c) => {
		const headers = new Headers();
		if (!c.query.cursor) headers.set("link", `<${mock.base}/candidates?cursor=2>; rel="next"`);
		return Response.json(
			c.query.cursor ? [{ id: 2, updated_at: "2025-03-02T00:00:00Z" }] : [{ id: 1, updated_at: "2025-03-01T00:00:00Z" }],
			{ headers },
		);
	});
	const state = memoryState();
	const config = { stream: "candidates", authType: "basic", token: "hk" };
	const first = await pull("greenhouse", config, state, true);
	expect(first.rows.map((r) => r.id)).toEqual([1, 2]);
	expect(mock.calls[0].headers.authorization).toBe(basic("hk", ""));
	expect(mock.calls[0].query.per_page).toBe("500");
	mock.calls.length = 0;
	await pull("greenhouse", config, state, true);
	expect(mock.calls[0].query.updated_after).toBe("2025-03-02T00:00:00.000Z");
});

test("bamboohr reads the directory and turns the users object into rows", async () => {
	mock.route("GET /employees/directory", () => ({ employees: [{ id: "1", displayName: "Ann" }] }));
	mock.route("GET /meta/users", () => ({ "5": { id: 5, employeeId: 1 }, "6": { id: 6, employeeId: 2 } }));
	const directory = await pull("bamboohr", { company: "acme", stream: "directory", authType: "basic", token: "key" });
	expect(directory.rows[0].displayName).toBe("Ann");
	expect(mock.calls[0].headers.authorization).toBe(basic("key", "x"));
	expect(mock.calls[0].headers.accept).toBe("application/json");
	const users = await pull("bamboohr", { company: "acme", stream: "users", authType: "basic", token: "key" });
	expect(users.rows.map((r) => r.employeeId)).toEqual([1, 2]);
});

test("square follows cursors for gets and for post searches", async () => {
	mock.route("GET /v2/customers", (c) =>
		c.query.cursor === "c2" ? { customers: [{ id: "u2" }] } : { customers: [{ id: "u1" }], cursor: "c2" },
	);
	mock.route("POST /v2/orders/search", (c) =>
		(c.body as { cursor?: string }).cursor
			? { orders: [{ id: "o2" }] }
			: { orders: [{ id: "o1" }], cursor: "oc" },
	);
	const customers = await pull("square", { stream: "customers" });
	expect(customers.rows.map((r) => r.id)).toEqual(["u1", "u2"]);
	const orders = await pull("square", { stream: "orders", locationIds: "L1,L2" });
	expect(orders.rows.map((r) => r.id)).toEqual(["o1", "o2"]);
	expect((mock.calls.at(-2)?.body as { location_ids: string[] }).location_ids).toEqual(["L1", "L2"]);
});

test("sendgrid follows _metadata.next and pages suppressions by offset", async () => {
	mock.route("GET /v3/marketing/lists", (c) =>
		c.query.page_token === "2"
			? { result: [{ id: "l2" }], _metadata: {} }
			: { result: [{ id: "l1" }], _metadata: { next: `${mock.base}/v3/marketing/lists?page_token=2` } },
	);
	mock.route("GET /v3/suppression/bounces", () => [{ email: "a@x.io", reason: "550" }]);
	const lists = await pull("sendgrid", { stream: "lists" });
	expect(lists.rows.map((r) => r.id)).toEqual(["l1", "l2"]);
	const bounces = await pull("sendgrid", { stream: "suppression_bounces" });
	expect(bounces.rows[0].email).toBe("a@x.io");
	expect(mock.calls.at(-1)?.query.limit).toBe("500");
});

test("calendly follows pagination.next_page and filters events by start time", async () => {
	mock.route("GET /scheduled_events", (c) =>
		c.query.page_token === "2"
			? { collection: [{ uri: "e2", start_time: "2025-03-02T00:00:00.000000Z" }], pagination: {} }
			: {
					collection: [{ uri: "e1", start_time: "2025-03-01T00:00:00.000000Z" }],
					pagination: { next_page: `${mock.base}/scheduled_events?organization=org&page_token=2` },
				},
	);
	const state = memoryState();
	const config = { organization: "https://api.calendly.com/organizations/1", stream: "scheduled_events" };
	const first = await pull("calendly", config, state, true);
	expect(first.rows.map((r) => r.uri)).toEqual(["e1", "e2"]);
	mock.calls.length = 0;
	await pull("calendly", config, state, true);
	expect(mock.calls[0].query.min_start_time).toBe("2025-03-02T00:00:00.000Z");
});

test("typeform pages responses with the after token", async () => {
	mock.route("GET /forms/f1/responses", (c) =>
		c.query.after === "t999"
			? { items: [{ response_id: "last", token: "t1000", submitted_at: "2025-03-03T00:00:00Z" }] }
			: {
					items: Array.from({ length: 1000 }, (_, i) => ({ response_id: `r${i}`, token: `t${i}`, submitted_at: "2025-03-01T00:00:00Z" })),
				},
	);
	const result = await pull("typeform", { stream: "responses", formId: "f1" });
	expect(result.rows.length).toBe(1001);
	expect(mock.calls[1].query.after).toBe("t999");
	expect(mock.calls[0].query.page_size).toBe("1000");
});

test("smartsheet maps cell values to the column titles", async () => {
	mock.route("GET /sheets/77", () => ({
		columns: [{ id: 1, title: "Task" }, { id: 2, title: "Done" }],
		rows: [{ id: 100, rowNumber: 1, cells: [{ columnId: 1, value: "ship" }, { columnId: 2, value: true }] }],
	}));
	const result = await pull("smartsheet", { stream: "rows", sheetId: "77" });
	expect(result.rows[0]).toMatchObject({ id: 100, row_number: 1, Task: "ship", Done: true });
});

test("zoom exchanges account credentials and pages with next_page_token", async () => {
	mock.route("POST /oauth/token", () => ({ access_token: "ztok", expires_in: 3600 }));
	mock.route("GET /users", (c) =>
		c.query.next_page_token === "np"
			? { users: [{ id: "u2" }] }
			: { users: [{ id: "u1" }], next_page_token: "np" },
	);
	const result = await pull("zoom", {
		stream: "users",
		authType: "oauth2-client-credentials",
		clientId: "c",
		clientSecret: "s",
		accountId: "acc",
		tokenUrl: `${mock.base}/oauth/token`,
	});
	expect(result.rows.map((r) => r.id)).toEqual(["u1", "u2"]);
	const form = String(mock.calls[0].body);
	expect(form).toContain("grant_type=account_credentials");
	expect(form).toContain("account_id=acc");
	expect(mock.calls[1].headers.authorization).toBe("Bearer ztok");
});

test("every extra source is registered with a stream list and an auth default", () => {
	for (const id of [
		"zoho-crm", "quickbooks", "xero", "netsuite", "workday", "google-analytics", "google-ads", "meta-ads", "mixpanel",
		"segment", "amplitude", "datadog", "snowflake-rest", "box", "dropbox", "google-drive", "dynamics-365", "marketo",
		"braze", "klaviyo", "greenhouse", "bamboohr", "square", "sendgrid", "calendly", "typeform", "smartsheet", "zoom",
	]) {
		const spec = sourceById(id);
		expect(spec?.streams.length).toBeGreaterThan(0);
		expect(spec?.auth.modes).toContain(spec?.auth.default);
	}
});

import {
	type AuthSpec,
	type Config,
	type FieldSpec,
	formatSince,
	type PaginationSpec,
	type SinceFormat,
	type SourceSpec,
	type StreamCtx,
	type StreamSpec,
} from "./saas-engine";

export const enc = encodeURIComponent;

export const str = (config: Config, key: string) => {
	const value = config[key];
	return typeof value === "string"
		? value.trim()
		: typeof value === "number" || typeof value === "boolean"
			? String(value)
			: "";
};

export const need = (config: Config, key: string) => {
	const value = str(config, key);
	if (!value) throw new Error(`config.${key} is required`);
	return value;
};

export const asObject = (value: unknown, name: string): Record<string, unknown> => {
	if (value === undefined || value === null || value === "") return {};
	if (typeof value === "object" && !Array.isArray(value))
		return value as Record<string, unknown>;
	if (typeof value === "string") {
		try {
			const parsed = JSON.parse(value);
			if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed))
				return parsed as Record<string, unknown>;
		} catch {}
	}
	throw new Error(`config.${name} must be a json object`);
};

export const unknownStream = (id: string, stream: string, known: string[]): never => {
	throw new Error(`unknown stream ${stream} for ${id}, use one of ${known.join(", ")}`);
};

export const tableOf =
	(id: string, table: Record<string, (ctx: StreamCtx) => StreamSpec>) =>
	(ctx: StreamCtx): StreamSpec => {
		const build = table[ctx.stream];
		if (!build) return unknownStream(id, ctx.stream, Object.keys(table));
		return build(ctx);
	};

export const afterSince =
	(field: string, since: string | number | undefined) => (record: unknown) => {
		if (since === undefined) return record;
		const value = field
			.split(".")
			.reduce<unknown>(
				(cur, part) => (cur as Record<string, unknown> | undefined)?.[part],
				record,
			);
		if (typeof value !== "string" && typeof value !== "number") return record;
		return value > since ? record : null;
	};

const oauthModes: AuthSpec["modes"] = ["oauth2-client-credentials", "oauth2-refresh"];

const bearerAuth = (extra: Partial<AuthSpec> = {}): AuthSpec => ({
	default: "bearer",
	modes: ["bearer", ...oauthModes],
	...extra,
});

const salesforceDefaults: Record<string, string> = {
	Account:
		"Id, Name, Type, Industry, BillingCountry, AnnualRevenue, NumberOfEmployees, OwnerId, CreatedDate, SystemModstamp",
	Contact:
		"Id, AccountId, FirstName, LastName, Email, Phone, Title, OwnerId, CreatedDate, SystemModstamp",
	Opportunity:
		"Id, AccountId, Name, StageName, Amount, CloseDate, Probability, OwnerId, IsClosed, IsWon, CreatedDate, SystemModstamp",
	Lead: "Id, FirstName, LastName, Company, Email, Status, LeadSource, OwnerId, IsConverted, CreatedDate, SystemModstamp",
	Case: "Id, CaseNumber, AccountId, ContactId, Subject, Status, Priority, Origin, OwnerId, CreatedDate, SystemModstamp",
	User: "Id, Username, Name, Email, IsActive, ProfileId, UserRoleId, CreatedDate, SystemModstamp",
	Task: "Id, Subject, Status, Priority, WhoId, WhatId, OwnerId, ActivityDate, CreatedDate, SystemModstamp",
	Campaign:
		"Id, Name, Type, Status, StartDate, EndDate, BudgetedCost, ActualCost, CreatedDate, SystemModstamp",
};

export const salesforce: SourceSpec = {
	id: "salesforce",
	name: "Salesforce",
	description: "read sobjects with soql, oauth2 and incremental sync on SystemModstamp",
	category: "crm",
	baseUrl: "{instanceUrl}",
	defaults: { apiVersion: "62.0" },
	fields: [
		{ key: "instanceUrl", label: "Instance url", required: true },
		{ key: "apiVersion", label: "Api version", required: false },
		{ key: "fields", label: "Fields (comma separated)", required: false },
		{ key: "where", label: "Soql where clause", required: false },
		{ key: "soql", label: "Full soql query", required: false },
	],
	auth: bearerAuth({
		default: "oauth2-client-credentials",
		tokenUrl: "{baseUrl}/services/oauth2/token",
		authorizeUrl: "{baseUrl}/services/oauth2/authorize",
		authorizeScope: "api refresh_token",
	}),
	streams: Object.keys(salesforceDefaults),
	stream: (ctx) => {
		const object = ctx.stream;
		if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(object))
			throw new Error(`invalid sobject name ${object}`);
		const custom = str(ctx.config, "soql");
		const since = ctx.since === undefined ? undefined : formatSince(ctx.since, "soql");
		const fields =
			str(ctx.config, "fields") ||
			salesforceDefaults[object] ||
			"Id, Name, CreatedDate, SystemModstamp";
		const where = [str(ctx.config, "where"), since ? `SystemModstamp > ${since}` : ""]
			.filter(Boolean)
			.map((clause) => `(${clause})`)
			.join(" AND ");
		const q =
			custom ||
			`SELECT ${fields} FROM ${object}${where ? ` WHERE ${where}` : ""} ORDER BY SystemModstamp ASC`;
		return {
			path: `/services/data/v${str(ctx.config, "apiVersion") || "62.0"}/query`,
			query: { q },
			recordPath: "records",
			pagination: { type: "next-url", nextPath: "nextRecordsUrl" },
			drop: ["attributes"],
			key: "Id",
			incremental: { field: "SystemModstamp", initial: undefined },
		};
	},
};

const hubspotObjects = [
	"contacts",
	"companies",
	"deals",
	"tickets",
	"products",
	"line_items",
	"quotes",
	"calls",
	"emails",
	"meetings",
	"notes",
	"tasks",
];

export const hubspot: SourceSpec = {
	id: "hubspot",
	name: "HubSpot",
	description: "read crm objects, owners and pipelines, with search based incremental sync",
	category: "crm",
	baseUrl: "https://api.hubapi.com",
	fields: [
		{ key: "properties", label: "Properties (comma separated)", required: false },
	],
	auth: bearerAuth({
		default: "bearer",
		modes: ["bearer", "oauth2-refresh"],
		tokenUrl: "https://api.hubapi.com/oauth/v1/token",
		authorizeUrl: "https://app.hubspot.com/oauth/authorize",
		authorizeScope: "crm.objects.contacts.read crm.objects.companies.read crm.objects.deals.read",
	}),
	streams: [...hubspotObjects, "owners"],
	requestsPerSecond: 8,
	stream: (ctx) => {
		const properties = str(ctx.config, "properties")
			.split(",")
			.map((p) => p.trim())
			.filter(Boolean);
		const flat = (record: unknown) => {
			const r = record as { properties?: Record<string, unknown> };
			const { properties: props, ...rest } = r;
			return { ...rest, ...(props ?? {}) };
		};
		if (ctx.stream === "owners")
			return {
				path: "/crm/v3/owners",
				query: { limit: 100 },
				recordPath: "results",
				pagination: { type: "cursor", cursorPath: "paging.next.after", cursorParam: "after" },
			};
		if (!hubspotObjects.includes(ctx.stream))
			return unknownStream("hubspot", ctx.stream, [...hubspotObjects, "owners"]);
		const incremental = { field: "updatedAt" };
		if (ctx.since !== undefined)
			return {
				path: `/crm/v3/objects/${ctx.stream}/search`,
				method: "POST",
				body: {
					filterGroups: [
						{
							filters: [
								{
									propertyName: "hs_lastmodifieddate",
									operator: "GTE",
									value: formatSince(ctx.since, "epoch-ms"),
								},
							],
						},
					],
					sorts: [{ propertyName: "hs_lastmodifieddate", direction: "ASCENDING" }],
					limit: 100,
					properties,
				},
				recordPath: "results",
				pagination: { type: "cursor", cursorPath: "paging.next.after", cursorParam: "after", in: "body" },
				map: flat,
				incremental,
			};
		return {
			path: `/crm/v3/objects/${ctx.stream}`,
			query: { limit: 100, properties: properties.join(",") || undefined },
			recordPath: "results",
			pagination: { type: "cursor", cursorPath: "paging.next.after", cursorParam: "after" },
			map: flat,
			incremental,
		};
	},
};

const zendeskLists: Record<string, string> = {
	users: "users",
	organizations: "organizations",
	groups: "groups",
	ticket_fields: "ticket_fields",
	brands: "brands",
	macros: "macros",
	views: "views",
	sla_policies: "sla_policies",
};

export const zendesk: SourceSpec = {
	id: "zendesk",
	name: "Zendesk",
	description: "read tickets through the incremental export, plus users, organizations and more",
	category: "support",
	baseUrl: "https://{subdomain}.zendesk.com",
	fields: [
		{ key: "subdomain", label: "Subdomain", required: true },
		{ key: "email", label: "Agent email", required: false },
	],
	auth: {
		default: "basic",
		modes: ["basic", "bearer"],
		basicUser: "{email}/token",
	},
	streams: ["tickets", "ticket_events", ...Object.keys(zendeskLists)],
	stream: (ctx) => {
		if (ctx.stream === "tickets" || ctx.stream === "ticket_events") {
			const field = ctx.stream === "tickets" ? "tickets" : "ticket_events";
			return {
				path: `/api/v2/incremental/${field}.json`,
				query: { start_time: ctx.since === undefined ? 0 : formatSince(ctx.since, "epoch") },
				recordPath: field,
				pagination: { type: "next-url", nextPath: "next_page" },
				stopWhen: { path: "end_of_stream", equals: true },
				incremental: { field: ctx.stream === "tickets" ? "generated_timestamp" : "created_at" },
			};
		}
		const list = zendeskLists[ctx.stream];
		if (!list) return unknownStream("zendesk", ctx.stream, ["tickets", "ticket_events", ...Object.keys(zendeskLists)]);
		return {
			path: `/api/v2/${ctx.stream}.json`,
			query: { "page[size]": 100 },
			recordPath: list,
			pagination: { type: "next-url", nextPath: "links.next" },
			stopWhen: { path: "meta.has_more", equals: false },
		};
	},
};

const jqlSplit = (jql: string) => {
	const index = jql.search(/\s+order\s+by\s+/i);
	return index < 0 ? jql : jql.slice(0, index);
};

export const jira: SourceSpec = {
	id: "jira",
	name: "Jira",
	description: "read issues with jql, projects and users from jira cloud or data center",
	category: "support",
	baseUrl: "https://{domain}.atlassian.net",
	fields: [
		{ key: "domain", label: "Atlassian site name", required: true },
		{ key: "email", label: "Account email", required: false },
		{ key: "jql", label: "Jql filter", required: false },
		{ key: "fields", label: "Issue fields (comma separated)", required: false },
	],
	auth: {
		default: "basic",
		modes: ["basic", "bearer", "oauth2-refresh"],
		basicUser: "{email}",
		tokenUrl: "https://auth.atlassian.com/oauth/token",
		authorizeUrl: "https://auth.atlassian.com/authorize",
		authorizeScope: "read:jira-work read:jira-user offline_access",
		authorizeParams: { audience: "api.atlassian.com", prompt: "consent" },
	},
	streams: ["issues", "projects", "users", "boards"],
	stream: (ctx) => {
		if (ctx.stream === "issues") {
			const where = jqlSplit(str(ctx.config, "jql")) || "created >= -36500d";
			const since = ctx.since === undefined ? "" : ` AND updated >= "${formatSince(ctx.since, "jql")}"`;
			return {
				path: "/rest/api/3/search/jql",
				query: {
					jql: `(${where})${since} ORDER BY updated ASC`,
					fields: str(ctx.config, "fields") || "*all",
					maxResults: 100,
				},
				recordPath: "issues",
				pagination: { type: "cursor", cursorPath: "nextPageToken", cursorParam: "nextPageToken" },
				incremental: { field: "fields.updated" },
			};
		}
		if (ctx.stream === "projects")
			return {
				path: "/rest/api/3/project/search",
				recordPath: "values",
				pagination: { type: "offset", limit: 50, limitParam: "maxResults", offsetParam: "startAt", shortStops: false },
				stopWhen: { path: "isLast", equals: true },
			};
		if (ctx.stream === "users")
			return {
				path: "/rest/api/3/users/search",
				pagination: { type: "offset", limit: 100, limitParam: "maxResults", offsetParam: "startAt" },
			};
		if (ctx.stream === "boards")
			return {
				path: "/rest/agile/1.0/board",
				recordPath: "values",
				pagination: { type: "offset", limit: 50, limitParam: "maxResults", offsetParam: "startAt", shortStops: false },
				stopWhen: { path: "isLast", equals: true },
			};
		return unknownStream("jira", ctx.stream, ["issues", "projects", "users", "boards"]);
	},
};

const githubHeaders = {
	accept: "application/vnd.github+json",
	"x-github-api-version": "2022-11-28",
};

const githubRepoPath = (config: Config) => `/repos/${enc(need(config, "owner"))}/${enc(need(config, "repo"))}`;

const githubStreams = [
	"repos",
	"issues",
	"pulls",
	"commits",
	"stargazers",
	"releases",
	"contributors",
	"workflow_runs",
	"labels",
	"milestones",
	"members",
];

export const github: SourceSpec = {
	id: "github",
	name: "GitHub",
	description: "read repositories, issues, pull requests, commits and more from github or enterprise server",
	category: "developer",
	baseUrl: "https://api.github.com",
	fields: [
		{ key: "owner", label: "Owner (user or org)", required: false },
		{ key: "ownerType", label: "Owner type (user or org)", required: false },
		{ key: "repo", label: "Repository", required: false },
		{ key: "state", label: "Issue and pull state (open, closed, all)", required: false },
	],
	auth: { default: "bearer", modes: ["bearer", "none"] },
	headers: githubHeaders,
	streams: githubStreams,
	stream: (ctx) => {
		const page: PaginationSpec = { type: "link-header" };
		const base = { query: { per_page: 100 } as Record<string, string | number | undefined> };
		const state = str(ctx.config, "state") || "all";
		switch (ctx.stream) {
			case "repos": {
				const owner = str(ctx.config, "owner");
				const path = !owner
					? "/user/repos"
					: str(ctx.config, "ownerType") === "org"
						? `/orgs/${enc(owner)}/repos`
						: `/users/${enc(owner)}/repos`;
				return { path, query: { ...base.query, sort: "updated", direction: "asc" }, pagination: page, incremental: { field: "updated_at" }, map: afterSince("updated_at", ctx.since) };
			}
			case "issues":
				return {
					path: `${githubRepoPath(ctx.config)}/issues`,
					query: {
						...base.query,
						state,
						sort: "updated",
						direction: "asc",
						since: ctx.since === undefined ? undefined : formatSince(ctx.since, "iso"),
					},
					pagination: page,
					incremental: { field: "updated_at" },
					map: afterSince("updated_at", ctx.since),
				};
			case "pulls":
				return {
					path: `${githubRepoPath(ctx.config)}/pulls`,
					query: { ...base.query, state, sort: "updated", direction: "asc" },
					pagination: page,
					incremental: { field: "updated_at" },
					map: afterSince("updated_at", ctx.since),
				};
			case "commits":
				return {
					path: `${githubRepoPath(ctx.config)}/commits`,
					query: {
						...base.query,
						since: ctx.since === undefined ? undefined : formatSince(ctx.since, "iso"),
					},
					pagination: page,
					incremental: { field: "commit.committer.date" },
					key: "sha",
				};
			case "stargazers":
				return {
					path: `${githubRepoPath(ctx.config)}/stargazers`,
					query: base.query,
					headers: { accept: "application/vnd.github.star+json" },
					pagination: page,
					key: "user_id",
					map: (r) => {
						const star = r as { starred_at?: string; user?: Record<string, unknown> };
						return { starred_at: star.starred_at, user_id: star.user?.id, user_login: star.user?.login };
					},
				};
			case "releases":
				return { path: `${githubRepoPath(ctx.config)}/releases`, query: base.query, pagination: page };
			case "contributors":
				return { path: `${githubRepoPath(ctx.config)}/contributors`, query: base.query, pagination: page };
			case "workflow_runs":
				return {
					path: `${githubRepoPath(ctx.config)}/actions/runs`,
					query: {
						...base.query,
						created: ctx.since === undefined ? undefined : `>=${formatSince(ctx.since, "iso")}`,
					},
					recordPath: "workflow_runs",
					pagination: page,
					incremental: { field: "created_at" },
				};
			case "labels":
				return { path: `${githubRepoPath(ctx.config)}/labels`, query: base.query, pagination: page };
			case "milestones":
				return { path: `${githubRepoPath(ctx.config)}/milestones`, query: { ...base.query, state }, pagination: page };
			case "members":
				return { path: `/orgs/${enc(need(ctx.config, "owner"))}/members`, query: base.query, pagination: page };
			default:
				return unknownStream("github", ctx.stream, githubStreams);
		}
	},
};

const gitlabStreams = [
	"projects",
	"groups",
	"users",
	"issues",
	"merge_requests",
	"commits",
	"pipelines",
	"branches",
	"tags",
];

export const gitlab: SourceSpec = {
	id: "gitlab",
	name: "GitLab",
	description: "read projects, issues, merge requests, commits and pipelines from gitlab.com or self managed",
	category: "developer",
	baseUrl: "https://gitlab.com/api/v4",
	fields: [{ key: "projectId", label: "Project id or full path", required: false }],
	auth: {
		default: "api-key",
		modes: ["api-key", "bearer", "oauth2-refresh"],
		header: "private-token",
		tokenUrl: "https://gitlab.com/oauth/token",
		authorizeUrl: "https://gitlab.com/oauth/authorize",
		authorizeScope: "read_api",
	},
	streams: gitlabStreams,
	stream: (ctx) => {
		const page: PaginationSpec = { type: "link-header" };
		const project = () => `/projects/${enc(need(ctx.config, "projectId"))}`;
		const since = ctx.since === undefined ? undefined : formatSince(ctx.since, "iso");
		const sorted = { order_by: "updated_at", sort: "asc" };
		switch (ctx.stream) {
			case "projects":
				return {
					path: "/projects",
					query: { per_page: 100, membership: "true", order_by: "last_activity_at", sort: "asc", last_activity_after: since },
					pagination: page,
					incremental: { field: "last_activity_at" },
				};
			case "groups":
				return { path: "/groups", query: { per_page: 100 }, pagination: page };
			case "users":
				return { path: "/users", query: { per_page: 100, active: "true" }, pagination: page };
			case "issues":
				return {
					path: ctx.config.projectId ? `${project()}/issues` : "/issues",
					query: { per_page: 100, scope: "all", ...sorted, updated_after: since },
					pagination: page,
					incremental: { field: "updated_at" },
				};
			case "merge_requests":
				return {
					path: ctx.config.projectId ? `${project()}/merge_requests` : "/merge_requests",
					query: { per_page: 100, scope: "all", ...sorted, updated_after: since },
					pagination: page,
					incremental: { field: "updated_at" },
				};
			case "commits":
				return {
					path: `${project()}/repository/commits`,
					query: { per_page: 100, since },
					pagination: page,
					incremental: { field: "committed_date" },
					key: "id",
				};
			case "pipelines":
				return {
					path: `${project()}/pipelines`,
					query: { per_page: 100, ...sorted, updated_after: since },
					pagination: page,
					incremental: { field: "updated_at" },
				};
			case "branches":
				return { path: `${project()}/repository/branches`, query: { per_page: 100 }, pagination: page, key: "name" };
			case "tags":
				return { path: `${project()}/repository/tags`, query: { per_page: 100 }, pagination: page, key: "name" };
			default:
				return unknownStream("gitlab", ctx.stream, gitlabStreams);
		}
	},
};

const slackCursor = (limit = 200): PaginationSpec => ({
	type: "cursor",
	cursorPath: "response_metadata.next_cursor",
	cursorParam: "cursor",
	limit,
	limitParam: "limit",
});

const slackFail = { path: "ok", equals: false, messagePath: "error" };

export const slack: SourceSpec = {
	id: "slack",
	name: "Slack",
	description: "read channels, users and message history with the slack web api",
	category: "messaging",
	baseUrl: "https://slack.com/api",
	fields: [{ key: "channel", label: "Channel id for messages", required: false }],
	auth: { default: "bearer", modes: ["bearer"] },
	streams: ["channels", "users", "messages", "usergroups"],
	requestsPerSecond: 1,
	webhook: "slack",
	stream: (ctx) => {
		if (ctx.stream === "channels")
			return {
				path: "/conversations.list",
				query: { types: "public_channel,private_channel", exclude_archived: "true" },
				recordPath: "channels",
				pagination: slackCursor(),
				failIf: slackFail,
			};
		if (ctx.stream === "users")
			return { path: "/users.list", recordPath: "members", pagination: slackCursor(), failIf: slackFail };
		if (ctx.stream === "usergroups")
			return { path: "/usergroups.list", recordPath: "usergroups", failIf: slackFail };
		if (ctx.stream === "messages")
			return {
				path: "/conversations.history",
				query: { channel: need(ctx.config, "channel"), oldest: ctx.since },
				recordPath: "messages",
				pagination: slackCursor(),
				failIf: slackFail,
				key: "ts",
				incremental: { field: "ts" },
			};
		return unknownStream("slack", ctx.stream, ["channels", "users", "messages", "usergroups"]);
	},
};

const sheetRows = (data: unknown) => {
	const values = (data as { values?: unknown[][] } | null)?.values;
	if (!Array.isArray(values) || values.length === 0) return [];
	const used = new Set<string>();
	const header = (values[0] ?? []).map((cell, i) => {
		const base = String(cell ?? "").trim() || `column_${i + 1}`;
		let name = base;
		for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
		used.add(name);
		return name;
	});
	return values.slice(1).map((row) => Object.fromEntries(header.map((name, i) => [name, row[i] ?? null])));
};

export const googleSheets: SourceSpec = {
	id: "google-sheets",
	name: "Google Sheets",
	description: "read a sheet range as rows, taking the first row as the header",
	category: "files",
	baseUrl: "https://sheets.googleapis.com",
	fields: [
		{ key: "spreadsheetId", label: "Spreadsheet id", required: true },
		{ key: "range", label: "A1 range or sheet name", required: false },
	],
	auth: {
		default: "oauth2-refresh",
		modes: ["oauth2-refresh", "jwt-bearer", "bearer", "api-key", "none"],
		tokenUrl: "https://oauth2.googleapis.com/token",
		authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
		authorizeScope: "https://www.googleapis.com/auth/spreadsheets.readonly",
		authorizeParams: { access_type: "offline", prompt: "consent" },
		query: "key",
	},
	streams: ["values", "sheets"],
	stream: (ctx) => {
		const id = enc(need(ctx.config, "spreadsheetId"));
		if (ctx.stream === "sheets")
			return {
				path: `/v4/spreadsheets/${id}`,
				query: { fields: "sheets.properties" },
				recordPath: "sheets[*].properties",
			};
		if (ctx.stream !== "values") return unknownStream("google-sheets", ctx.stream, ["values", "sheets"]);
		return {
			path: `/v4/spreadsheets/${id}/values/${enc(str(ctx.config, "range") || "Sheet1")}`,
			query: { valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "FORMATTED_STRING" },
			records: sheetRows,
		};
	},
};

export const airtable: SourceSpec = {
	id: "airtable",
	name: "Airtable",
	description: "read table records with views and formulas, or list the base schema",
	category: "files",
	baseUrl: "https://api.airtable.com",
	fields: [
		{ key: "baseId", label: "Base id", required: true },
		{ key: "table", label: "Table name or id", required: false },
		{ key: "view", label: "View", required: false },
		{ key: "filterByFormula", label: "Filter formula", required: false },
		{ key: "modifiedField", label: "Last modified field for incremental", required: false },
	],
	auth: { default: "bearer", modes: ["bearer", "oauth2-refresh"], tokenUrl: "https://airtable.com/oauth2/v1/token", authorizeUrl: "https://airtable.com/oauth2/v1/authorize", authorizeScope: "data.records:read schema.bases:read", tokenAuth: "basic" },
	streams: ["records", "tables"],
	requestsPerSecond: 5,
	stream: (ctx) => {
		const base = enc(need(ctx.config, "baseId"));
		if (ctx.stream === "tables")
			return { path: `/v0/meta/bases/${base}/tables`, recordPath: "tables" };
		if (ctx.stream !== "records") return unknownStream("airtable", ctx.stream, ["records", "tables"]);
		const modified = str(ctx.config, "modifiedField");
		const user = str(ctx.config, "filterByFormula");
		const clauses = [
			user,
			modified && ctx.since !== undefined
				? `IS_AFTER({${modified}}, '${formatSince(ctx.since, "iso")}')`
				: "",
		].filter(Boolean);
		return {
			path: `/v0/${base}/${enc(need(ctx.config, "table"))}`,
			query: {
				pageSize: 100,
				view: str(ctx.config, "view") || undefined,
				filterByFormula: clauses.length > 1 ? `AND(${clauses.join(", ")})` : clauses[0],
			},
			recordPath: "records",
			pagination: { type: "cursor", cursorPath: "offset", cursorParam: "offset" },
			map: (record) => {
				const r = record as { id: string; createdTime: string; fields: Record<string, unknown> };
				return { id: r.id, createdTime: r.createdTime, ...r.fields };
			},
			incremental: modified ? { field: `fields['${modified}']` } : undefined,
		};
	},
};

const plainText = (items: unknown) =>
	Array.isArray(items) ? items.map((i) => (i as { plain_text?: string }).plain_text ?? "").join("") : "";

export const notionValue = (prop: unknown): unknown => {
	const p = prop as Record<string, unknown> & { type?: string };
	const value = p?.[p?.type ?? ""];
	switch (p?.type) {
		case "title":
		case "rich_text":
			return plainText(value);
		case "number":
		case "checkbox":
		case "url":
		case "email":
		case "phone_number":
		case "created_time":
		case "last_edited_time":
			return value ?? null;
		case "select":
		case "status":
			return (value as { name?: string } | null)?.name ?? null;
		case "multi_select":
			return Array.isArray(value) ? value.map((v) => (v as { name: string }).name).join(",") : null;
		case "date":
			return (value as { start?: string } | null)?.start ?? null;
		case "people":
			return Array.isArray(value) ? value.map((v) => (v as { name?: string; id: string }).name ?? (v as { id: string }).id).join(",") : null;
		case "relation":
			return Array.isArray(value) ? value.map((v) => (v as { id: string }).id).join(",") : null;
		case "formula": {
			const formula = value as Record<string, unknown> | null;
			return formula ? (formula[String(formula.type)] ?? null) : null;
		}
		case "rollup": {
			const rollup = value as Record<string, unknown> | null;
			const inner = rollup?.[String(rollup?.type)];
			return typeof inner === "object" ? JSON.stringify(inner) : (inner ?? null);
		}
		case "created_by":
		case "last_edited_by":
			return (value as { id?: string } | null)?.id ?? null;
		case "files":
			return Array.isArray(value) ? value.map((v) => (v as { name: string }).name).join(",") : null;
		default:
			return value === undefined ? null : JSON.stringify(value);
	}
};

const notionPage = (record: unknown) => {
	const r = record as Record<string, unknown> & { properties?: Record<string, unknown> };
	const props = Object.fromEntries(Object.entries(r.properties ?? {}).map(([k, v]) => [k, notionValue(v)]));
	return {
		id: r.id,
		created_time: r.created_time,
		last_edited_time: r.last_edited_time,
		archived: r.archived,
		url: r.url,
		...props,
	};
};

const notionBodyCursor: PaginationSpec = {
	type: "cursor",
	cursorPath: "next_cursor",
	cursorParam: "start_cursor",
	in: "body",
	hasMorePath: "has_more",
};

export const notion: SourceSpec = {
	id: "notion",
	name: "Notion",
	description: "query databases and search pages, with block children and users",
	category: "files",
	baseUrl: "https://api.notion.com",
	fields: [
		{ key: "databaseId", label: "Database id", required: false },
		{ key: "blockId", label: "Block or page id for blocks", required: false },
	],
	auth: { default: "bearer", modes: ["bearer"] },
	headers: { "notion-version": "2022-06-28" },
	streams: ["database", "search", "users", "blocks"],
	requestsPerSecond: 3,
	stream: (ctx) => {
		const sort = { timestamp: "last_edited_time", direction: "ascending" };
		const filter =
			ctx.since === undefined
				? undefined
				: { timestamp: "last_edited_time", last_edited_time: { on_or_after: formatSince(ctx.since, "iso") } };
		if (ctx.stream === "database")
			return {
				path: `/v1/databases/${enc(need(ctx.config, "databaseId"))}/query`,
				method: "POST",
				body: { page_size: 100, sorts: [sort], ...(filter ? { filter } : {}) },
				recordPath: "results",
				pagination: notionBodyCursor,
				map: notionPage,
				incremental: { field: "last_edited_time" },
			};
		if (ctx.stream === "search")
			return {
				path: "/v1/search",
				method: "POST",
				body: { page_size: 100, sort },
				recordPath: "results",
				pagination: notionBodyCursor,
				map: afterSince("last_edited_time", ctx.since),
				incremental: { field: "last_edited_time" },
			};
		if (ctx.stream === "users")
			return {
				path: "/v1/users",
				query: { page_size: 100 },
				recordPath: "results",
				pagination: { type: "cursor", cursorPath: "next_cursor", cursorParam: "start_cursor", hasMorePath: "has_more" },
			};
		if (ctx.stream === "blocks")
			return {
				path: `/v1/blocks/${enc(need(ctx.config, "blockId"))}/children`,
				query: { page_size: 100 },
				recordPath: "results",
				pagination: { type: "cursor", cursorPath: "next_cursor", cursorParam: "start_cursor", hasMorePath: "has_more" },
			};
		return unknownStream("notion", ctx.stream, ["database", "search", "users", "blocks"]);
	},
};

const stripeStreams = [
	"customers",
	"charges",
	"invoices",
	"subscriptions",
	"payment_intents",
	"products",
	"prices",
	"balance_transactions",
	"refunds",
	"payouts",
	"disputes",
	"plans",
	"coupons",
	"events",
];

export const stripe: SourceSpec = {
	id: "stripe",
	name: "Stripe",
	description: "read customers, charges, invoices, subscriptions and more, incremental on created",
	category: "payments",
	baseUrl: "https://api.stripe.com",
	fields: [],
	auth: { default: "bearer", modes: ["bearer"] },
	streams: stripeStreams,
	webhook: "stripe",
	stream: (ctx) => {
		if (!stripeStreams.includes(ctx.stream)) return unknownStream("stripe", ctx.stream, stripeStreams);
		return {
			path: `/v1/${ctx.stream}`,
			recordPath: "data",
			pagination: { type: "last-id", param: "starting_after", hasMorePath: "has_more", limit: 100, limitParam: "limit" },
			incremental: { field: "created", descending: true },
		};
	},
};

const shopifyStreams: Record<string, { path: string; record: string; since?: string; query?: Record<string, string> }> = {
	orders: { path: "orders.json", record: "orders", since: "updated_at_min", query: { status: "any" } },
	customers: { path: "customers.json", record: "customers", since: "updated_at_min" },
	products: { path: "products.json", record: "products", since: "updated_at_min" },
	custom_collections: { path: "custom_collections.json", record: "custom_collections", since: "updated_at_min" },
	smart_collections: { path: "smart_collections.json", record: "smart_collections", since: "updated_at_min" },
	draft_orders: { path: "draft_orders.json", record: "draft_orders", since: "updated_at_min" },
	locations: { path: "locations.json", record: "locations" },
	price_rules: { path: "price_rules.json", record: "price_rules", since: "updated_at_min" },
	inventory_items: { path: "inventory_items.json", record: "inventory_items" },
};

export const shopify: SourceSpec = {
	id: "shopify",
	name: "Shopify",
	description: "read orders, customers, products and more from the shopify admin rest api",
	category: "commerce",
	baseUrl: "https://{shop}.myshopify.com/admin/api/{apiVersion}",
	defaults: { apiVersion: "2025-01" },
	fields: [
		{ key: "shop", label: "Shop subdomain", required: true },
		{ key: "apiVersion", label: "Api version", required: false },
		{ key: "ids", label: "Comma separated ids, needed for inventory items", required: false },
	],
	auth: {
		default: "api-key",
		modes: ["api-key", "oauth2-client-credentials"],
		header: "x-shopify-access-token",
		tokenUrl: "https://{shop}.myshopify.com/admin/oauth/access_token",
	},
	streams: Object.keys(shopifyStreams),
	webhook: "shopify",
	stream: (ctx) => {
		const def = shopifyStreams[ctx.stream];
		if (!def) return unknownStream("shopify", ctx.stream, Object.keys(shopifyStreams));
		return {
			path: `/${def.path}`,
			query: {
				...(def.query ?? {}),
				limit: 250,
				ids: ctx.stream === "inventory_items" ? need(ctx.config, "ids") : undefined,
				...(def.since && ctx.since !== undefined ? { [def.since]: formatSince(ctx.since, "iso") } : {}),
			},
			recordPath: def.record,
			pagination: { type: "link-header" },
			incremental: def.since ? { field: "updated_at" } : undefined,
		};
	},
};

const snowTime = (since: string | number) => formatSince(since, "iso").replace("T", " ").slice(0, 19);

const servicenowTables = ["incident", "change_request", "problem", "sys_user", "cmdb_ci", "task", "sc_request"];

export const servicenow: SourceSpec = {
	id: "servicenow",
	name: "ServiceNow",
	description: "read any table through the table api with encoded queries and incremental sync on sys_updated_on",
	category: "support",
	baseUrl: "https://{instance}.service-now.com",
	fields: [
		{ key: "instance", label: "Instance name", required: true },
		{ key: "table", label: "Table", required: false },
		{ key: "query", label: "Encoded query", required: false },
		{ key: "fields", label: "Fields (comma separated)", required: false },
		{ key: "displayValue", label: "Display value (true, false, all)", required: false },
	],
	auth: {
		default: "basic",
		modes: ["basic", "bearer", ...oauthModes],
		basicUser: "{username}",
		tokenUrl: "{baseUrl}/oauth_token.do",
	},
	streams: servicenowTables,
	stream: (ctx) => {
		const table = str(ctx.config, "table") || ctx.stream;
		if (!/^[a-z][a-z0-9_]*$/.test(table)) throw new Error(`invalid table name ${table}`);
		const parts = [
			str(ctx.config, "query"),
			ctx.since === undefined ? "" : `sys_updated_on>${snowTime(ctx.since)}`,
			"ORDERBYsys_updated_on",
			"ORDERBYsys_id",
		].filter(Boolean);
		return {
			path: `/api/now/table/${table}`,
			query: {
				sysparm_query: parts.join("^"),
				sysparm_fields: str(ctx.config, "fields") || undefined,
				sysparm_display_value: str(ctx.config, "displayValue") || "false",
				sysparm_exclude_reference_link: "true",
			},
			recordPath: "result",
			pagination: { type: "offset", limit: 1000, limitParam: "sysparm_limit", offsetParam: "sysparm_offset" },
			key: "sys_id",
			incremental: { field: "sys_updated_on" },
		};
	},
};

const odataSince = (version: string, field: string, since: string | number) => {
	const iso = formatSince(since, "iso");
	return version === "v2" ? `${field} gt datetime'${iso.slice(0, 19)}'` : `${field} gt ${iso}`;
};

export const odataSource = (input: {
	id: string;
	name: string;
	description: string;
	category: string;
	defaults?: Record<string, string>;
	extraFields?: FieldSpec[];
	extraQuery?: (config: Config) => Record<string, string | undefined>;
}): SourceSpec => ({
	id: input.id,
	name: input.name,
	description: input.description,
	category: input.category,
	baseUrl: "{serviceUrl}",
	defaults: input.defaults,
	fields: [
		{ key: "serviceUrl", label: "Service root url", required: true },
		{ key: "entitySet", label: "Entity set", required: false },
		{ key: "version", label: "Odata version (v4 or v2)", required: false },
		{ key: "select", label: "Select (comma separated)", required: false },
		{ key: "filter", label: "Filter expression", required: false },
		{ key: "orderby", label: "Order by", required: false },
		{ key: "expand", label: "Expand", required: false },
		{ key: "modifiedField", label: "Modified field for incremental", required: false },
		{ key: "pageSize", label: "Page size", required: false },
		...(input.extraFields ?? []),
	],
	auth: {
		default: "basic",
		modes: ["basic", "bearer", "none", ...oauthModes],
		basicUser: "{username}",
	},
	streams: ["entities"],
	stream: (ctx) => {
		const version = str(ctx.config, "version") || "v4";
		const set = str(ctx.config, "entitySet") || (ctx.stream === "entities" ? need(ctx.config, "entitySet") : ctx.stream);
		const modified = str(ctx.config, "modifiedField");
		const filter = [
			str(ctx.config, "filter"),
			modified && ctx.since !== undefined ? odataSince(version, modified, ctx.since) : "",
		]
			.filter(Boolean)
			.map((c, _, all) => (all.length > 1 ? `(${c})` : c))
			.join(" and ");
		const size = Number(str(ctx.config, "pageSize")) || 1000;
		return {
			path: `/${set.split("/").map(enc).join("/")}`,
			query: {
				$select: str(ctx.config, "select") || undefined,
				$filter: filter || undefined,
				$orderby: str(ctx.config, "orderby") || (modified ? `${modified} asc` : undefined),
				$expand: str(ctx.config, "expand") || undefined,
				$format: version === "v2" ? "json" : undefined,
				$top: version === "v2" ? undefined : size,
				...(input.extraQuery?.(ctx.config) ?? {}),
			},
			headers: version === "v2" ? {} : { prefer: `odata.maxpagesize=${size}` },
			recordPath: version === "v2" ? "d.results" : "value",
			pagination: { type: "next-url", nextPath: version === "v2" ? "d.__next" : "['@odata.nextLink']" },
			incremental: modified ? { field: modified } : undefined,
		};
	},
});

export const odata = odataSource({
	id: "odata",
	name: "OData",
	description: "read any odata v2 or v4 entity set with select, filter, paging and incremental sync",
	category: "generic",
});

export const sapOdata = odataSource({
	id: "sap-odata",
	name: "SAP OData",
	description: "read sap gateway and s/4hana odata services, v2 by default, with the sap client parameter",
	category: "erp",
	defaults: { version: "v2" },
	extraFields: [{ key: "sapClient", label: "Sap client", required: false }],
	extraQuery: (config) => ({ "sap-client": str(config, "sapClient") || undefined }),
});

const jsonIfString = (value: unknown, name: string) =>
	typeof value === "string" && value.trim() ? asObject(value, name) : (value as Record<string, unknown> | undefined);

export const graphql: SourceSpec = {
	id: "graphql",
	name: "GraphQL",
	description: "run a graphql query with relay style cursor paging against any endpoint",
	category: "generic",
	baseUrl: "{endpointUrl}",
	fields: [
		{ key: "endpointUrl", label: "Endpoint url", required: true },
		{ key: "query", label: "Query", required: true },
		{ key: "variables", label: "Variables (json)", required: false },
		{ key: "recordPath", label: "Record path, e.g. data.items.nodes", required: true },
		{ key: "cursorPath", label: "End cursor path, e.g. data.items.pageInfo.endCursor", required: false },
		{ key: "hasNextPath", label: "Has next page path", required: false },
		{ key: "cursorVariable", label: "Cursor variable name (default after)", required: false },
		{ key: "operationName", label: "Operation name", required: false },
	],
	auth: { default: "bearer", modes: ["bearer", "api-key", "basic", "none", ...oauthModes], basicUser: "{username}" },
	streams: ["query"],
	stream: (ctx) => {
		const cursorPath = str(ctx.config, "cursorPath");
		const variable = str(ctx.config, "cursorVariable") || "after";
		const body: Record<string, unknown> = {
			query: need(ctx.config, "query"),
			variables: { ...(jsonIfString(ctx.config.variables, "variables") ?? {}) },
		};
		if (str(ctx.config, "operationName")) body.operationName = str(ctx.config, "operationName");
		return {
			path: "",
			method: "POST",
			body,
			recordPath: need(ctx.config, "recordPath"),
			pagination: cursorPath
				? {
						type: "cursor",
						cursorPath,
						cursorParam: `variables.${variable}`,
						in: "body",
						hasMorePath: str(ctx.config, "hasNextPath") || undefined,
					}
				: { type: "none" },
			failIf: { path: "errors[0]", messagePath: "errors[0].message" },
		};
	},
};

const graphPagination: PaginationSpec = { type: "next-url", nextPath: "['@odata.nextLink']" };

const graphAuth = (): AuthSpec => ({
	default: "oauth2-client-credentials",
	modes: ["oauth2-client-credentials", "oauth2-refresh", "bearer"],
	tokenUrl: "https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token",
	authorizeUrl: "https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/authorize",
	authorizeScope: "Sites.Read.All Files.Read.All offline_access",
	scope: "https://graph.microsoft.com/.default",
});

const listItem = (record: unknown) => {
	const r = record as { fields?: Record<string, unknown> };
	const { fields, ...rest } = r;
	return { ...rest, ...(fields ?? {}) };
};

export const sharepoint: SourceSpec = {
	id: "sharepoint",
	name: "SharePoint",
	description: "read sites, lists, list items and document library files through microsoft graph",
	category: "files",
	baseUrl: "https://graph.microsoft.com",
	defaults: { apiVersion: "v1.0" },
	fields: [
		{ key: "tenantId", label: "Tenant id", required: false },
		{ key: "siteId", label: "Site id", required: false },
		{ key: "listId", label: "List id", required: false },
		{ key: "driveId", label: "Drive id", required: false },
		{ key: "folderPath", label: "Folder path in the drive", required: false },
		{ key: "search", label: "Site search text", required: false },
	],
	auth: graphAuth(),
	streams: ["sites", "lists", "items", "files", "libraries"],
	stream: (ctx) => {
		const v = `/${str(ctx.config, "apiVersion") || "v1.0"}`;
		const site = () => `${v}/sites/${enc(need(ctx.config, "siteId"))}`;
		const common = { recordPath: "value", pagination: graphPagination };
		const modified = { field: "lastModifiedDateTime" };
		switch (ctx.stream) {
			case "sites":
				return { path: `${v}/sites`, query: { search: str(ctx.config, "search") || "*" }, ...common };
			case "lists":
				return { path: `${site()}/lists`, ...common };
			case "libraries":
				return { path: `${site()}/drives`, ...common };
			case "items":
				return {
					path: `${site()}/lists/${enc(need(ctx.config, "listId"))}/items`,
					query: { expand: "fields", $top: 200 },
					...common,
					map: (r) => {
						const rec = r as { lastModifiedDateTime?: string };
						return ctx.since !== undefined && (rec.lastModifiedDateTime ?? "") <= String(ctx.since) ? null : listItem(r);
					},
					incremental: modified,
				};
			case "files": {
				const drive = str(ctx.config, "driveId");
				const folder = str(ctx.config, "folderPath").replace(/^\/+|\/+$/g, "");
				const root = drive ? `${v}/drives/${enc(drive)}` : `${site()}/drive`;
				const path = folder
					? `${root}/root:/${folder.split("/").map(enc).join("/")}:/children`
					: `${root}/root/children`;
				return { path, query: { $top: 200 }, ...common, map: afterSince("lastModifiedDateTime", ctx.since), incremental: modified, key: "id" };
			}
			default:
				return unknownStream("sharepoint", ctx.stream, ["sites", "lists", "items", "files", "libraries"]);
		}
	},
};

export const onedrive: SourceSpec = {
	id: "onedrive",
	name: "OneDrive",
	description: "list files and folders of a onedrive or drive through microsoft graph",
	category: "files",
	baseUrl: "https://graph.microsoft.com",
	defaults: { apiVersion: "v1.0" },
	fields: [
		{ key: "tenantId", label: "Tenant id", required: false },
		{ key: "userId", label: "User id or principal name, empty for me", required: false },
		{ key: "driveId", label: "Drive id", required: false },
		{ key: "folderPath", label: "Folder path", required: false },
	],
	auth: {
		...graphAuth(),
		default: "oauth2-refresh",
		tokenUrl: "https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token",
		scope: "https://graph.microsoft.com/.default offline_access",
		authorizeScope: "Files.Read offline_access",
	},
	streams: ["files", "recent", "shared"],
	stream: (ctx) => {
		const v = `/${str(ctx.config, "apiVersion") || "v1.0"}`;
		const user = str(ctx.config, "userId");
		const drive = str(ctx.config, "driveId");
		const root = drive ? `${v}/drives/${enc(drive)}` : user ? `${v}/users/${enc(user)}/drive` : `${v}/me/drive`;
		const common = { recordPath: "value", pagination: graphPagination, key: "id" };
		const modified = { field: "lastModifiedDateTime" };
		if (ctx.stream === "recent") return { path: `${root}/recent`, ...common };
		if (ctx.stream === "shared") return { path: `${root}/sharedWithMe`, ...common };
		if (ctx.stream !== "files") return unknownStream("onedrive", ctx.stream, ["files", "recent", "shared"]);
		const folder = str(ctx.config, "folderPath").replace(/^\/+|\/+$/g, "");
		return {
			path: folder ? `${root}/root:/${folder.split("/").map(enc).join("/")}:/children` : `${root}/root/children`,
			query: { $top: 200 },
			...common,
			map: afterSince("lastModifiedDateTime", ctx.since),
			incremental: modified,
		};
	},
};

const paginationOf = (value: unknown): PaginationSpec => {
	const parsed = asObject(value, "pagination");
	if (!parsed.type) return { type: "none" };
	return parsed as PaginationSpec;
};

export const restTemplate: SourceSpec = {
	id: "rest-template",
	name: "REST API template",
	description: "declarative rest source: auth (api key, basic, bearer, oauth2), cursor, offset, page, next url and link header paging, backoff and incremental sync",
	category: "generic",
	baseUrl: "{baseUrl}",
	fields: [
		{ key: "baseUrl", label: "Base url", required: true },
		{ key: "path", label: "Path", required: false },
		{ key: "method", label: "Method (GET or POST)", required: false },
		{ key: "query", label: "Query params (json)", required: false },
		{ key: "headers", label: "Headers (json)", required: false },
		{ key: "body", label: "Body (json)", required: false },
		{ key: "recordPath", label: "Record path", required: false },
		{ key: "pagination", label: "Pagination (json)", required: false },
		{ key: "incremental", label: "Incremental (json: field, param, format, initial)", required: false },
		{ key: "primaryKey", label: "Primary key column for incremental merge", required: false },
		{ key: "apiKeyName", label: "Api key header or query name", required: false },
		{ key: "apiKeyIn", label: "Api key location (header or query)", required: false },
	],
	auth: { default: "none", modes: ["none", "bearer", "api-key", "basic", ...oauthModes], basicUser: "{username}" },
	streams: ["records"],
	stream: (ctx) => {
		const config = ctx.config;
		const incremental = asObject(config.incremental, "incremental");
		const method = (str(config, "method") || "GET").toUpperCase();
		if (method !== "GET" && method !== "POST") throw new Error("config.method must be GET or POST");
		const body = typeof config.body === "string" && config.body.trim() ? (() => {
			try {
				return JSON.parse(config.body as string);
			} catch {
				return config.body;
			}
		})() : config.body;
		return {
			path: str(config, "path"),
			method,
			query: asObject(config.query, "query") as Record<string, string>,
			headers: asObject(config.headers, "headers") as Record<string, string>,
			body: method === "POST" ? body : undefined,
			recordPath: str(config, "recordPath") || undefined,
			pagination: paginationOf(config.pagination),
			key: str(config, "primaryKey") || undefined,
			incremental: incremental.field
				? {
						field: String(incremental.field),
						param: incremental.param ? String(incremental.param) : undefined,
						format: incremental.format as SinceFormat | undefined,
						initial: incremental.initial as string | number | undefined,
					}
				: undefined,
		};
	},
};

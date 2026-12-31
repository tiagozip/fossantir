import {
	formatSince,
	type PaginationSpec,
	type SourceSpec,
	type StreamCtx,
	type StreamSpec,
} from "./saas-engine";
import { enc, need, str, unknownStream } from "./saas-sources";

const oauth = ["oauth2-client-credentials", "oauth2-refresh"] as const;

const linearQueries: Record<string, { field: string; selection: string }> = {
	issues: {
		field: "issues",
		selection:
			"id identifier title description priority estimate createdAt updatedAt completedAt state { name type } assignee { id name } team { id key } project { id name }",
	},
	projects: {
		field: "projects",
		selection: "id name state progress startDate targetDate createdAt updatedAt lead { id name }",
	},
	teams: { field: "teams", selection: "id key name description createdAt updatedAt" },
	users: { field: "users", selection: "id name email displayName active admin createdAt updatedAt" },
	cycles: {
		field: "cycles",
		selection: "id number name startsAt endsAt completedAt team { id key } createdAt updatedAt",
	},
};

export const linear: SourceSpec = {
	id: "linear",
	name: "Linear",
	description: "read issues, projects, teams, users and cycles through the linear graphql api",
	category: "developer",
	baseUrl: "https://api.linear.app",
	fields: [],
	auth: {
		default: "api-key",
		modes: ["api-key", "bearer", ...oauth],
		header: "authorization",
		tokenUrl: "https://api.linear.app/oauth/token",
	},
	streams: Object.keys(linearQueries),
	stream: (ctx) => {
		const def = linearQueries[ctx.stream];
		if (!def) return unknownStream("linear", ctx.stream, Object.keys(linearQueries));
		const query = `query($after: String, $filter: ${
			def.field === "issues" ? "IssueFilter" : def.field === "projects" ? "ProjectFilter" : def.field === "teams" ? "TeamFilter" : def.field === "users" ? "UserFilter" : "CycleFilter"
		}) { ${def.field}(first: 100, after: $after, filter: $filter) { nodes { ${def.selection} } pageInfo { hasNextPage endCursor } } }`;
		return {
			path: "/graphql",
			method: "POST",
			body: {
				query,
				variables: ctx.since === undefined ? {} : { filter: { updatedAt: { gt: formatSince(ctx.since, "iso") } } },
			},
			recordPath: `data.${def.field}.nodes`,
			pagination: {
				type: "cursor",
				cursorPath: `data.${def.field}.pageInfo.endCursor`,
				cursorParam: "variables.after",
				in: "body",
				hasMorePath: `data.${def.field}.pageInfo.hasNextPage`,
			},
			failIf: { path: "errors[0]", messagePath: "errors[0].message" },
			incremental: { field: "updatedAt" },
		};
	},
};

const asanaPage: PaginationSpec = {
	type: "cursor",
	cursorPath: "next_page.offset",
	cursorParam: "offset",
	limit: 100,
	limitParam: "limit",
};

export const asana: SourceSpec = {
	id: "asana",
	name: "Asana",
	description: "read workspaces, projects, tasks and users from asana",
	category: "work",
	baseUrl: "https://app.asana.com/api/1.0",
	fields: [
		{ key: "workspace", label: "Workspace gid", required: false },
		{ key: "project", label: "Project gid for tasks", required: false },
	],
	auth: { default: "bearer", modes: ["bearer", "oauth2-refresh"], tokenUrl: "https://app.asana.com/-/oauth_token" },
	streams: ["workspaces", "projects", "tasks", "users"],
	stream: (ctx) => {
		const common = { recordPath: "data", pagination: asanaPage };
		if (ctx.stream === "workspaces") return { path: "/workspaces", ...common };
		if (ctx.stream === "projects")
			return { path: "/projects", query: { workspace: need(ctx.config, "workspace"), opt_fields: "name,archived,created_at,modified_at,owner.name,team.name" }, ...common };
		if (ctx.stream === "users")
			return { path: "/users", query: { workspace: need(ctx.config, "workspace"), opt_fields: "name,email" }, ...common };
		if (ctx.stream === "tasks")
			return {
				path: "/tasks",
				query: {
					project: need(ctx.config, "project"),
					opt_fields: "name,completed,completed_at,created_at,modified_at,due_on,assignee.name,notes",
					modified_since: ctx.since === undefined ? undefined : formatSince(ctx.since, "iso"),
				},
				...common,
				key: "gid",
				incremental: { field: "modified_at" },
			};
		return unknownStream("asana", ctx.stream, ["workspaces", "projects", "tasks", "users"]);
	},
};

const pagerdutyLists: Record<string, string> = {
	services: "services",
	users: "users",
	teams: "teams",
	escalation_policies: "escalation_policies",
	schedules: "schedules",
	priorities: "priorities",
};

export const pagerduty: SourceSpec = {
	id: "pagerduty",
	name: "PagerDuty",
	description: "read incidents, services, users, teams and schedules from the pagerduty rest api",
	category: "support",
	baseUrl: "https://api.pagerduty.com",
	fields: [],
	auth: { default: "api-key", modes: ["api-key", "bearer"], header: "authorization", prefix: "Token token=" },
	headers: { accept: "application/vnd.pagerduty+json;version=2" },
	streams: ["incidents", ...Object.keys(pagerdutyLists)],
	stream: (ctx) => {
		const page: PaginationSpec = { type: "offset", limit: 100, limitParam: "limit", offsetParam: "offset", shortStops: false };
		if (ctx.stream === "incidents")
			return {
				path: "/incidents",
				query: {
					sort_by: "created_at:asc",
					since: ctx.since === undefined ? undefined : formatSince(ctx.since, "iso"),
				},
				recordPath: "incidents",
				pagination: page,
				stopWhen: { path: "more", equals: false },
				incremental: { field: "created_at" },
			};
		const list = pagerdutyLists[ctx.stream];
		if (!list) return unknownStream("pagerduty", ctx.stream, ["incidents", ...Object.keys(pagerdutyLists)]);
		return { path: `/${ctx.stream}`, recordPath: list, pagination: page, stopWhen: { path: "more", equals: false } };
	},
};

const intercomLists: Record<string, { path: string; record: string }> = {
	contacts: { path: "/contacts", record: "data" },
	companies: { path: "/companies", record: "data" },
	conversations: { path: "/conversations", record: "conversations" },
	admins: { path: "/admins", record: "admins" },
	tags: { path: "/tags", record: "data" },
};

export const intercom: SourceSpec = {
	id: "intercom",
	name: "Intercom",
	description: "read contacts, companies, conversations, admins and tags from intercom",
	category: "support",
	baseUrl: "https://api.intercom.io",
	fields: [],
	auth: { default: "bearer", modes: ["bearer", "oauth2-refresh"], tokenUrl: "https://api.intercom.io/auth/eagle/token" },
	headers: { "intercom-version": "2.11" },
	streams: Object.keys(intercomLists),
	stream: (ctx) => {
		const def = intercomLists[ctx.stream];
		if (!def) return unknownStream("intercom", ctx.stream, Object.keys(intercomLists));
		return {
			path: def.path,
			recordPath: def.record,
			pagination: {
				type: "cursor",
				cursorPath: "pages.next.starting_after",
				cursorParam: "starting_after",
				limit: ctx.stream === "contacts" || ctx.stream === "conversations" ? 150 : 60,
				limitParam: "per_page",
			},
		};
	},
};

const pipedriveLists = ["deals", "persons", "organizations", "activities", "pipelines", "stages", "users", "products", "leads"];

export const pipedrive: SourceSpec = {
	id: "pipedrive",
	name: "Pipedrive",
	description: "read deals, persons, organizations, activities and pipelines",
	category: "crm",
	baseUrl: "https://api.pipedrive.com/v1",
	fields: [],
	auth: { default: "api-key", modes: ["api-key", "bearer", "oauth2-refresh"], query: "api_token", tokenUrl: "https://oauth.pipedrive.com/oauth/token", tokenAuth: "basic" },
	streams: pipedriveLists,
	stream: (ctx) => {
		if (!pipedriveLists.includes(ctx.stream)) return unknownStream("pipedrive", ctx.stream, pipedriveLists);
		return {
			path: `/${ctx.stream}`,
			recordPath: "data",
			pagination: {
				type: "cursor",
				cursorPath: "additional_data.pagination.next_start",
				cursorParam: "start",
				limit: 500,
				limitParam: "limit",
			},
		};
	},
};

export const okta: SourceSpec = {
	id: "okta",
	name: "Okta",
	description: "read users, groups, applications and the system log from okta",
	category: "identity",
	baseUrl: "https://{domain}.okta.com",
	fields: [{ key: "domain", label: "Okta domain prefix", required: true }],
	auth: { default: "api-key", modes: ["api-key", "bearer"], header: "authorization", prefix: "SSWS " },
	streams: ["users", "groups", "apps", "logs"],
	stream: (ctx) => {
		const page: PaginationSpec = { type: "link-header" };
		if (ctx.stream === "users") return { path: "/api/v1/users", query: { limit: 200 }, pagination: page };
		if (ctx.stream === "groups") return { path: "/api/v1/groups", query: { limit: 200 }, pagination: page };
		if (ctx.stream === "apps") return { path: "/api/v1/apps", query: { limit: 200 }, pagination: page };
		if (ctx.stream === "logs")
			return {
				path: "/api/v1/logs",
				query: {
					limit: 1000,
					sortOrder: "ASCENDING",
					since: ctx.since === undefined ? undefined : formatSince(ctx.since, "iso"),
				},
				pagination: page,
				key: "uuid",
				incremental: { field: "published" },
			};
		return unknownStream("okta", ctx.stream, ["users", "groups", "apps", "logs"]);
	},
};

export const mailchimp: SourceSpec = {
	id: "mailchimp",
	name: "Mailchimp",
	description: "read audiences, members, campaigns and reports from the mailchimp marketing api",
	category: "marketing",
	baseUrl: "https://{dc}.api.mailchimp.com/3.0",
	fields: [
		{ key: "dc", label: "Data center prefix, e.g. us21", required: true },
		{ key: "listId", label: "Audience id for members", required: false },
	],
	auth: { default: "basic", modes: ["basic", "bearer"], basicUser: "fossantir" },
	streams: ["lists", "members", "campaigns", "reports"],
	stream: (ctx) => {
		const page: PaginationSpec = { type: "offset", limit: 500, limitParam: "count", offsetParam: "offset" };
		if (ctx.stream === "lists") return { path: "/lists", recordPath: "lists", pagination: page };
		if (ctx.stream === "campaigns") return { path: "/campaigns", recordPath: "campaigns", pagination: page };
		if (ctx.stream === "reports") return { path: "/reports", recordPath: "reports", pagination: page };
		if (ctx.stream === "members")
			return {
				path: `/lists/${enc(need(ctx.config, "listId"))}/members`,
				query: { since_last_changed: ctx.since === undefined ? undefined : formatSince(ctx.since, "iso") },
				recordPath: "members",
				pagination: page,
				incremental: { field: "last_changed" },
			};
		return unknownStream("mailchimp", ctx.stream, ["lists", "members", "campaigns", "reports"]);
	},
};

const twilioStreams: Record<string, { path: string; record: string }> = {
	messages: { path: "Messages.json", record: "messages" },
	calls: { path: "Calls.json", record: "calls" },
	incoming_phone_numbers: { path: "IncomingPhoneNumbers.json", record: "incoming_phone_numbers" },
	usage_records: { path: "Usage/Records.json", record: "usage_records" },
};

export const twilio: SourceSpec = {
	id: "twilio",
	name: "Twilio",
	description: "read messages, calls, phone numbers and usage from the twilio rest api",
	category: "messaging",
	baseUrl: "https://api.twilio.com",
	fields: [{ key: "accountSid", label: "Account sid", required: true }],
	auth: { default: "basic", modes: ["basic"], basicUser: "{accountSid}" },
	streams: Object.keys(twilioStreams),
	stream: (ctx) => {
		const def = twilioStreams[ctx.stream];
		if (!def) return unknownStream("twilio", ctx.stream, Object.keys(twilioStreams));
		return {
			path: `/2010-04-01/Accounts/${enc(need(ctx.config, "accountSid"))}/${def.path}`,
			query: { PageSize: 1000 },
			recordPath: def.record,
			pagination: { type: "next-url", nextPath: "next_page_uri" },
			key: "sid",
		};
	},
};

export const sentry: SourceSpec = {
	id: "sentry",
	name: "Sentry",
	description: "read projects, issues and events from sentry with cursor link headers",
	category: "developer",
	baseUrl: "https://sentry.io/api/0",
	fields: [
		{ key: "organization", label: "Organization slug", required: false },
		{ key: "project", label: "Project slug", required: false },
	],
	auth: { default: "bearer", modes: ["bearer"] },
	streams: ["projects", "issues", "events"],
	stream: (ctx) => {
		const page: PaginationSpec = { type: "link-header" };
		const org = () => enc(need(ctx.config, "organization"));
		if (ctx.stream === "projects") return { path: "/projects/", pagination: page };
		if (ctx.stream === "issues")
			return {
				path: `/projects/${org()}/${enc(need(ctx.config, "project"))}/issues/`,
				query: { query: str(ctx.config, "query") || "is:unresolved", sort: "date" },
				pagination: page,
			};
		if (ctx.stream === "events")
			return {
				path: `/projects/${org()}/${enc(need(ctx.config, "project"))}/events/`,
				pagination: page,
				key: "eventID",
			};
		return unknownStream("sentry", ctx.stream, ["projects", "issues", "events"]);
	},
};

export const freshdesk: SourceSpec = {
	id: "freshdesk",
	name: "Freshdesk",
	description: "read tickets, contacts, companies and agents from freshdesk",
	category: "support",
	baseUrl: "https://{domain}.freshdesk.com/api/v2",
	fields: [{ key: "domain", label: "Freshdesk subdomain", required: true }],
	auth: { default: "basic", modes: ["basic"], basicUser: "{token}", basicPassword: "X" },
	streams: ["tickets", "contacts", "companies", "agents"],
	stream: (ctx) => {
		const page: PaginationSpec = { type: "page", limit: 100, limitParam: "per_page", pageParam: "page", start: 1 };
		if (ctx.stream === "tickets")
			return {
				path: "/tickets",
				query: {
					order_by: "updated_at",
					order_type: "asc",
					updated_since: formatSince(ctx.since ?? "1970-01-01T00:00:00Z", "iso"),
				},
				pagination: page,
				incremental: { field: "updated_at" },
			};
		if (["contacts", "companies", "agents"].includes(ctx.stream))
			return { path: `/${ctx.stream}`, pagination: page };
		return unknownStream("freshdesk", ctx.stream, ["tickets", "contacts", "companies", "agents"]);
	},
};

export const confluence: SourceSpec = {
	id: "confluence",
	name: "Confluence",
	description: "read spaces and pages from confluence cloud",
	category: "files",
	baseUrl: "https://{domain}.atlassian.net/wiki",
	fields: [
		{ key: "domain", label: "Atlassian site name", required: true },
		{ key: "email", label: "Account email", required: false },
		{ key: "spaceId", label: "Space id to limit pages", required: false },
	],
	auth: { default: "basic", modes: ["basic", "bearer"], basicUser: "{email}" },
	streams: ["spaces", "pages"],
	stream: (ctx) => {
		const page: PaginationSpec = { type: "next-url", nextPath: "_links.next" };
		if (ctx.stream === "spaces") return { path: "/api/v2/spaces", query: { limit: 250 }, recordPath: "results", pagination: page };
		if (ctx.stream === "pages")
			return {
				path: str(ctx.config, "spaceId") ? `/api/v2/spaces/${enc(str(ctx.config, "spaceId"))}/pages` : "/api/v2/pages",
				query: { limit: 250 },
				recordPath: "results",
				pagination: page,
			};
		return unknownStream("confluence", ctx.stream, ["spaces", "pages"]);
	},
};

export const bitbucket: SourceSpec = {
	id: "bitbucket",
	name: "Bitbucket",
	description: "read repositories, pull requests and issues from bitbucket cloud",
	category: "developer",
	baseUrl: "https://api.bitbucket.org/2.0",
	fields: [
		{ key: "workspace", label: "Workspace slug", required: true },
		{ key: "repo", label: "Repository slug", required: false },
	],
	auth: { default: "basic", modes: ["basic", "bearer", "oauth2-client-credentials"], basicUser: "{username}", tokenUrl: "https://bitbucket.org/site/oauth2/access_token", tokenAuth: "basic" },
	streams: ["repositories", "pullrequests", "issues", "commits"],
	stream: (ctx) => {
		const page: PaginationSpec = { type: "next-url", nextPath: "next" };
		const ws = enc(need(ctx.config, "workspace"));
		const repo = () => `${ws}/${enc(need(ctx.config, "repo"))}`;
		const since = ctx.since === undefined ? undefined : formatSince(ctx.since, "iso");
		if (ctx.stream === "repositories")
			return {
				path: `/repositories/${ws}`,
				query: { pagelen: 100, sort: "updated_on", q: since ? `updated_on > ${since}` : undefined },
				recordPath: "values",
				pagination: page,
				key: "uuid",
				incremental: { field: "updated_on" },
			};
		if (ctx.stream === "pullrequests")
			return {
				path: `/repositories/${repo()}/pullrequests`,
				query: { pagelen: 50, state: "OPEN,MERGED,DECLINED,SUPERSEDED", sort: "updated_on", q: since ? `updated_on > ${since}` : undefined },
				recordPath: "values",
				pagination: page,
				incremental: { field: "updated_on" },
			};
		if (ctx.stream === "issues")
			return {
				path: `/repositories/${repo()}/issues`,
				query: { pagelen: 100, sort: "updated_on", q: since ? `updated_on > ${since}` : undefined },
				recordPath: "values",
				pagination: page,
				incremental: { field: "updated_on" },
			};
		if (ctx.stream === "commits")
			return { path: `/repositories/${repo()}/commits`, query: { pagelen: 100 }, recordPath: "values", pagination: page, key: "hash" };
		return unknownStream("bitbucket", ctx.stream, ["repositories", "pullrequests", "issues", "commits"]);
	},
};

export const clickup: SourceSpec = {
	id: "clickup",
	name: "ClickUp",
	description: "read teams, spaces and tasks from clickup",
	category: "work",
	baseUrl: "https://api.clickup.com/api/v2",
	fields: [
		{ key: "teamId", label: "Team id for spaces", required: false },
		{ key: "listId", label: "List id for tasks", required: false },
	],
	auth: { default: "api-key", modes: ["api-key", "bearer"], header: "authorization" },
	streams: ["teams", "spaces", "tasks"],
	stream: (ctx) => {
		if (ctx.stream === "teams") return { path: "/team", recordPath: "teams" };
		if (ctx.stream === "spaces") return { path: `/team/${enc(need(ctx.config, "teamId"))}/space`, recordPath: "spaces" };
		if (ctx.stream === "tasks")
			return {
				path: `/list/${enc(need(ctx.config, "listId"))}/task`,
				query: {
					include_closed: "true",
					order_by: "updated",
					reverse: "true",
					date_updated_gt: ctx.since === undefined ? undefined : formatSince(ctx.since, "epoch-ms"),
				},
				recordPath: "tasks",
				pagination: { type: "page", pageParam: "page", start: 0 },
				stopWhen: { path: "last_page", equals: true },
				incremental: { field: "date_updated" },
			};
		return unknownStream("clickup", ctx.stream, ["teams", "spaces", "tasks"]);
	},
};

export const woocommerce: SourceSpec = {
	id: "woocommerce",
	name: "WooCommerce",
	description: "read orders, products and customers from the woocommerce rest api",
	category: "commerce",
	baseUrl: "{siteUrl}/wp-json/wc/v3",
	fields: [{ key: "siteUrl", label: "Store url", required: true }],
	auth: { default: "basic", modes: ["basic"], basicUser: "{username}" },
	streams: ["orders", "products", "customers", "coupons"],
	stream: (ctx: StreamCtx): StreamSpec => {
		if (!["orders", "products", "customers", "coupons"].includes(ctx.stream))
			return unknownStream("woocommerce", ctx.stream, ["orders", "products", "customers", "coupons"]);
		const dated = ctx.stream === "orders" || ctx.stream === "products";
		return {
			path: `/${ctx.stream}`,
			query: {
				orderby: dated ? "modified" : undefined,
				order: dated ? "asc" : undefined,
				modified_after: dated && ctx.since !== undefined ? formatSince(ctx.since, "iso") : undefined,
			},
			pagination: { type: "page", limit: 100, limitParam: "per_page", pageParam: "page", start: 1 },
			incremental: dated ? { field: "date_modified_gmt" } : undefined,
		};
	},
};

export const moreSources: SourceSpec[] = [
	linear,
	asana,
	pagerduty,
	intercom,
	pipedrive,
	okta,
	mailchimp,
	twilio,
	sentry,
	freshdesk,
	confluence,
	bitbucket,
	clickup,
	woocommerce,
];

import {
	formatSince,
	getPath,
	type PaginationSpec,
	type SourceSpec,
	type StreamCtx,
	type StreamSpec,
} from "./saas-engine";
import { afterSince, enc, need, str, tableOf, unknownStream } from "./saas-sources";

const oauth = ["oauth2-client-credentials", "oauth2-refresh"] as const;
const google = {
	tokenUrl: "https://oauth2.googleapis.com/token",
	authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
	authorizeParams: { access_type: "offline", prompt: "consent" },
};

type Row = Record<string, unknown>;

const attributes = (record: unknown) => {
	const { attributes: attrs, ...rest } = record as Row;
	delete rest.relationships;
	delete rest.links;
	return { ...rest, ...((attrs as Row | undefined) ?? {}) };
};

const objectRows = (value: unknown): unknown[] =>
	value && typeof value === "object" && !Array.isArray(value)
		? Object.entries(value as Row).map(([id, row]) => ({ id, ...(row as Row) }))
		: Array.isArray(value)
			? value
			: [];

const isoSince = (since: string | number | undefined) =>
	since === undefined ? undefined : formatSince(since, "iso");

const zohoModules: Record<string, string> = {
	Leads: "id,First_Name,Last_Name,Email,Company,Lead_Source,Lead_Status,Owner,Created_Time,Modified_Time",
	Contacts: "id,First_Name,Last_Name,Email,Phone,Account_Name,Owner,Created_Time,Modified_Time",
	Accounts: "id,Account_Name,Website,Industry,Phone,Owner,Created_Time,Modified_Time",
	Deals: "id,Deal_Name,Stage,Amount,Closing_Date,Account_Name,Owner,Created_Time,Modified_Time",
	Tasks: "id,Subject,Status,Due_Date,Owner,Created_Time,Modified_Time",
	Campaigns: "id,Campaign_Name,Type,Status,Start_Date,End_Date,Created_Time,Modified_Time",
	Products: "id,Product_Name,Product_Code,Unit_Price,Created_Time,Modified_Time",
	Vendors: "id,Vendor_Name,Email,Phone,Created_Time,Modified_Time",
	Quotes: "id,Subject,Quote_Stage,Grand_Total,Created_Time,Modified_Time",
	Sales_Orders: "id,Subject,Status,Grand_Total,Created_Time,Modified_Time",
	Invoices: "id,Subject,Status,Grand_Total,Created_Time,Modified_Time",
};

export const zoho: SourceSpec = {
	id: "zoho-crm",
	name: "Zoho CRM",
	description: "read leads, contacts, accounts, deals and more from zoho crm, incremental on Modified_Time",
	category: "crm",
	baseUrl: "https://www.zohoapis.{dc}/crm/v6",
	fields: [{ key: "dc", label: "Data center domain suffix (com, eu, in, com.au)", required: false }],
	defaults: { dc: "com" },
	auth: {
		default: "oauth2-refresh",
		modes: ["oauth2-refresh", "oauth2-client-credentials", "bearer"],
		tokenUrl: "https://accounts.zoho.{dc}/oauth/v2/token",
		tokenPrefix: "Zoho-oauthtoken ",
		scope: "ZohoCRM.modules.ALL",
	},
	streams: Object.keys(zohoModules),
	stream: (ctx) => {
		const fields = zohoModules[ctx.stream];
		if (!fields) return unknownStream("zoho-crm", ctx.stream, Object.keys(zohoModules));
		return {
			path: `/${ctx.stream}`,
			query: { fields: str(ctx.config, "fields") || fields, sort_by: "Modified_Time", sort_order: "asc" },
			recordPath: "data",
			pagination: { type: "page", limit: 200, limitParam: "per_page", pageParam: "page", start: 1 },
			incremental: { field: "Modified_Time" },
			map: afterSince("Modified_Time", ctx.since),
		};
	},
};

const quickbooksEntities = [
	"Customer",
	"Invoice",
	"Bill",
	"Vendor",
	"Item",
	"Account",
	"Payment",
	"Employee",
	"Estimate",
	"PurchaseOrder",
	"JournalEntry",
	"Purchase",
	"CreditMemo",
	"SalesReceipt",
];

export const quickbooks: SourceSpec = {
	id: "quickbooks",
	name: "QuickBooks Online",
	description: "read customers, invoices, bills, items and accounting entities through the quickbooks query api",
	category: "finance",
	baseUrl: "https://quickbooks.api.intuit.com/v3/company/{realmId}",
	fields: [{ key: "realmId", label: "Company (realm) id", required: true }],
	auth: {
		default: "oauth2-refresh",
		modes: ["oauth2-refresh", "bearer"],
		tokenUrl: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer",
		tokenAuth: "basic",
		authorizeUrl: "https://appcenter.intuit.com/connect/oauth2",
		authorizeScope: "com.intuit.quickbooks.accounting",
	},
	streams: quickbooksEntities,
	stream: (ctx) => {
		if (!quickbooksEntities.includes(ctx.stream))
			return unknownStream("quickbooks", ctx.stream, quickbooksEntities);
		const where = ctx.since === undefined ? "" : ` where MetaData.LastUpdatedTime > '${isoSince(ctx.since)}'`;
		return {
			path: "/query",
			query: { minorversion: "75" },
			headers: { accept: "application/json" },
			recordPath: `QueryResponse.${ctx.stream}`,
			key: "Id",
			pagination: {
				type: "offset",
				limit: 1000,
				template: {
					param: "query",
					text: `select * from ${ctx.stream}${where} order by MetaData.LastUpdatedTime startposition {position} maxresults {limit}`,
				},
			},
			incremental: { field: "MetaData.LastUpdatedTime" },
		};
	},
};

const xeroPaged = ["Contacts", "Invoices", "Payments", "BankTransactions", "CreditNotes", "ManualJournals", "PurchaseOrders", "Quotes"];
const xeroPlain = ["Accounts", "Items", "TaxRates", "TrackingCategories", "Organisation"];

export const xero: SourceSpec = {
	id: "xero",
	name: "Xero",
	description: "read contacts, invoices, payments, accounts and items from xero accounting",
	category: "finance",
	baseUrl: "https://api.xero.com/api.xro/2.0",
	fields: [{ key: "tenantId", label: "Tenant id", required: true }],
	auth: {
		default: "oauth2-client-credentials",
		modes: ["oauth2-client-credentials", "oauth2-refresh", "bearer"],
		tokenUrl: "https://identity.xero.com/connect/token",
		tokenAuth: "basic",
		authorizeUrl: "https://login.xero.com/identity/connect/authorize",
		authorizeScope: "offline_access accounting.transactions.read accounting.contacts.read accounting.settings.read",
		scope: "accounting.transactions.read accounting.contacts.read accounting.settings.read",
	},
	streams: [...xeroPaged, ...xeroPlain],
	stream: (ctx) => {
		const headers = { "xero-tenant-id": need(ctx.config, "tenantId"), accept: "application/json" };
		if (xeroPaged.includes(ctx.stream))
			return {
				path: `/${ctx.stream}`,
				headers,
				recordPath: ctx.stream,
				pagination: { type: "page", limit: 100, limitParam: "pageSize", pageParam: "page", start: 1 },
			};
		if (xeroPlain.includes(ctx.stream)) return { path: `/${ctx.stream}`, headers, recordPath: ctx.stream };
		return unknownStream("xero", ctx.stream, [...xeroPaged, ...xeroPlain]);
	},
};

const netsuiteRecords = ["customer", "vendor", "invoice", "salesOrder", "item", "employee", "contact", "purchaseOrder", "vendorBill", "journalEntry"];

export const netsuite: SourceSpec = {
	id: "netsuite",
	name: "NetSuite",
	description: "run suiteql queries and list records through the netsuite rest api",
	category: "erp",
	baseUrl: "https://{account}.suitetalk.api.netsuite.com/services/rest",
	fields: [
		{ key: "account", label: "Account id, for example 1234567 or 1234567-sb1", required: true },
		{ key: "query", label: "SuiteQL query for the suiteql stream", required: false },
	],
	auth: {
		default: "oauth2-refresh",
		modes: ["oauth2-refresh", "oauth2-client-credentials", "bearer"],
		tokenUrl: "{baseUrl}/auth/oauth2/v1/token",
		tokenAuth: "basic",
	},
	streams: ["suiteql", ...netsuiteRecords],
	stream: (ctx) => {
		const page: PaginationSpec = { type: "offset", limit: 1000, limitParam: "limit", offsetParam: "offset" };
		if (ctx.stream === "suiteql")
			return {
				path: "/query/v1/suiteql",
				method: "POST",
				headers: { prefer: "transient" },
				body: { q: need(ctx.config, "query") },
				recordPath: "items",
				drop: ["links"],
				pagination: page,
			};
		if (!netsuiteRecords.includes(ctx.stream))
			return unknownStream("netsuite", ctx.stream, ["suiteql", ...netsuiteRecords]);
		return { path: `/record/v1/${ctx.stream}`, recordPath: "items", drop: ["links"], pagination: page };
	},
};

export const workday: SourceSpec = {
	id: "workday",
	name: "Workday",
	description: "read workers through the workday rest api or any custom report as json, csv or xml",
	category: "hr",
	baseUrl: "https://{host}/ccx",
	fields: [
		{ key: "host", label: "Workday host, for example wd2-impl-services1.workday.com", required: true },
		{ key: "tenant", label: "Tenant name", required: true },
		{ key: "reportOwner", label: "Report owner username for the report stream", required: false },
		{ key: "reportName", label: "Report name for the report stream", required: false },
		{ key: "reportFormat", label: "Report format (json, csv, xml)", required: false },
	],
	auth: {
		default: "basic",
		modes: ["basic", "oauth2-refresh", "bearer"],
		basicUser: "{username}",
		tokenUrl: "{baseUrl}/oauth2/{tenant}/token",
	},
	streams: ["workers", "report"],
	stream: (ctx) => {
		const tenant = enc(need(ctx.config, "tenant"));
		if (ctx.stream === "workers")
			return {
				path: `/api/staffing/v6/${tenant}/workers`,
				recordPath: "data",
				pagination: { type: "offset", limit: 100, limitParam: "limit", offsetParam: "offset" },
			};
		if (ctx.stream !== "report") return unknownStream("workday", ctx.stream, ["workers", "report"]);
		const format = (str(ctx.config, "reportFormat") || "json").toLowerCase();
		if (!["json", "csv", "xml"].includes(format)) throw new Error("config.reportFormat must be json, csv or xml");
		return {
			path: `/service/customreport2/${tenant}/${enc(need(ctx.config, "reportOwner"))}/${enc(need(ctx.config, "reportName"))}`,
			query: { format },
			format: format as "json" | "csv" | "xml",
			recordPath: format === "json" ? "Report_Entry" : format === "xml" ? "Report_Data.Report_Entry" : undefined,
		};
	},
};

const gaRows = (data: unknown) => {
	const dims = ((getPath(data, "dimensionHeaders") as Row[] | undefined) ?? []).map((h) => String(h.name));
	const mets = ((getPath(data, "metricHeaders") as Row[] | undefined) ?? []).map((h) => String(h.name));
	return ((getPath(data, "rows") as Row[] | undefined) ?? []).map((row) => {
		const out: Row = {};
		((row.dimensionValues as Row[] | undefined) ?? []).forEach((v, i) => {
			out[dims[i] ?? `dimension_${i}`] = v.value;
		});
		((row.metricValues as Row[] | undefined) ?? []).forEach((v, i) => {
			const n = Number(v.value);
			out[mets[i] ?? `metric_${i}`] = Number.isFinite(n) ? n : v.value;
		});
		return out;
	});
};

const list = (config: StreamCtx["config"], key: string, fallback: string) =>
	(str(config, key) || fallback)
		.split(",")
		.map((v) => v.trim())
		.filter(Boolean);

export const googleAnalytics: SourceSpec = {
	id: "google-analytics",
	name: "Google Analytics 4",
	description: "run ga4 reports with any dimensions and metrics, or list the property metadata",
	category: "analytics",
	baseUrl: "https://analyticsdata.googleapis.com",
	fields: [
		{ key: "propertyId", label: "Property id", required: true },
		{ key: "dimensions", label: "Dimensions, comma separated", required: false },
		{ key: "metrics", label: "Metrics, comma separated", required: false },
		{ key: "startDate", label: "Start date, for example 30daysAgo", required: false },
		{ key: "endDate", label: "End date, for example today", required: false },
	],
	auth: {
		default: "jwt-bearer",
		modes: ["jwt-bearer", "oauth2-refresh", "bearer"],
		...google,
		authorizeScope: "https://www.googleapis.com/auth/analytics.readonly",
	},
	streams: ["report", "dimensions", "metrics"],
	stream: (ctx) => {
		const property = enc(need(ctx.config, "propertyId"));
		if (ctx.stream === "dimensions" || ctx.stream === "metrics")
			return { path: `/v1beta/properties/${property}/metadata`, recordPath: ctx.stream, key: "apiName" };
		if (ctx.stream !== "report") return unknownStream("google-analytics", ctx.stream, ["report", "dimensions", "metrics"]);
		return {
			path: `/v1beta/properties/${property}:runReport`,
			method: "POST",
			body: {
				dateRanges: [{ startDate: str(ctx.config, "startDate") || "30daysAgo", endDate: str(ctx.config, "endDate") || "today" }],
				dimensions: list(ctx.config, "dimensions", "date").map((name) => ({ name })),
				metrics: list(ctx.config, "metrics", "activeUsers,sessions").map((name) => ({ name })),
				limit: 10000,
				offset: 0,
			},
			records: gaRows,
			pagination: { type: "offset", limit: 10000, limitParam: "limit", offsetParam: "offset", in: "body" },
		};
	},
};

const gaqlQueries: Record<string, string> = {
	campaigns:
		"SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros FROM campaign",
	ad_groups: "SELECT ad_group.id, ad_group.name, ad_group.status, campaign.id FROM ad_group",
	ads: "SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.status, ad_group.id FROM ad_group_ad",
	keywords:
		"SELECT ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group.id FROM ad_group_criterion WHERE ad_group_criterion.type = KEYWORD",
	campaign_performance:
		"SELECT campaign.id, campaign.name, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE segments.date DURING LAST_30_DAYS",
};

export const googleAds: SourceSpec = {
	id: "google-ads",
	name: "Google Ads",
	description: "read campaigns, ad groups, ads, keywords and performance, or run any gaql query",
	category: "ads",
	baseUrl: "https://googleads.googleapis.com",
	fields: [
		{ key: "customerId", label: "Customer id without dashes", required: true },
		{ key: "developerToken", label: "Developer token", required: true, secret: true },
		{ key: "loginCustomerId", label: "Manager account id", required: false },
		{ key: "apiVersion", label: "Api version, for example v20", required: false },
		{ key: "query", label: "GAQL query for the query stream", required: false },
	],
	defaults: { apiVersion: "v20" },
	auth: {
		default: "oauth2-refresh",
		modes: ["oauth2-refresh", "jwt-bearer", "bearer"],
		...google,
		authorizeScope: "https://www.googleapis.com/auth/adwords",
	},
	streams: [...Object.keys(gaqlQueries), "query"],
	stream: (ctx) => {
		const query = ctx.stream === "query" ? need(ctx.config, "query") : gaqlQueries[ctx.stream];
		if (!query) return unknownStream("google-ads", ctx.stream, [...Object.keys(gaqlQueries), "query"]);
		const headers: Record<string, string> = { "developer-token": need(ctx.config, "developerToken") };
		if (str(ctx.config, "loginCustomerId")) headers["login-customer-id"] = str(ctx.config, "loginCustomerId");
		return {
			path: `/${str(ctx.config, "apiVersion") || "v20"}/customers/${enc(need(ctx.config, "customerId"))}/googleAds:search`,
			method: "POST",
			headers,
			body: { query, pageSize: 10000 },
			recordPath: "results",
			pagination: { type: "cursor", cursorPath: "nextPageToken", cursorParam: "pageToken", in: "body" },
		};
	},
};

const metaEdges: Record<string, string> = {
	campaigns: "id,name,status,objective,daily_budget,lifetime_budget,start_time,stop_time,created_time,updated_time",
	adsets: "id,name,status,campaign_id,daily_budget,optimization_goal,billing_event,start_time,end_time,created_time,updated_time",
	ads: "id,name,status,adset_id,campaign_id,created_time,updated_time",
	adcreatives: "id,name,title,body,object_type,status",
};

export const metaAds: SourceSpec = {
	id: "meta-ads",
	name: "Meta Ads",
	description: "read campaigns, ad sets, ads, creatives and insights from the meta marketing api",
	category: "ads",
	baseUrl: "https://graph.facebook.com/{apiVersion}",
	fields: [
		{ key: "accountId", label: "Ad account id, with or without act_", required: true },
		{ key: "apiVersion", label: "Graph api version, for example v21.0", required: false },
		{ key: "level", label: "Insights level (account, campaign, adset, ad)", required: false },
		{ key: "datePreset", label: "Insights date preset, for example last_30d", required: false },
	],
	defaults: { apiVersion: "v21.0" },
	auth: { default: "api-key", modes: ["api-key", "bearer"], query: "access_token" },
	streams: [...Object.keys(metaEdges), "insights"],
	stream: (ctx) => {
		const account = `act_${need(ctx.config, "accountId").replace(/^act_/, "")}`;
		const next: PaginationSpec = { type: "next-url", nextPath: "paging.next" };
		if (ctx.stream === "insights")
			return {
				path: `/${account}/insights`,
				query: {
					level: str(ctx.config, "level") || "campaign",
					date_preset: str(ctx.config, "datePreset") || "last_30d",
					time_increment: 1,
					limit: 500,
					fields: str(ctx.config, "fields") || "campaign_id,campaign_name,impressions,clicks,spend,reach,date_start,date_stop",
				},
				recordPath: "data",
				pagination: next,
			};
		const fields = metaEdges[ctx.stream];
		if (!fields) return unknownStream("meta-ads", ctx.stream, [...Object.keys(metaEdges), "insights"]);
		const filterable = ctx.stream !== "adcreatives";
		return {
			path: `/${account}/${ctx.stream}`,
			query: {
				fields: str(ctx.config, "fields") || fields,
				limit: 200,
				filtering:
					filterable && ctx.since !== undefined
						? JSON.stringify([{ field: "updated_time", operator: "GREATER_THAN", value: Number(formatSince(ctx.since, "epoch")) }])
						: undefined,
			},
			recordPath: "data",
			pagination: next,
			incremental: filterable ? { field: "updated_time" } : undefined,
		};
	},
};

export const mixpanel: SourceSpec = {
	id: "mixpanel",
	name: "Mixpanel",
	description: "export raw events from mixpanel as one row per event with its properties as columns",
	category: "analytics",
	baseUrl: "https://{host}",
	fields: [
		{ key: "host", label: "Export host (data.mixpanel.com, data-eu.mixpanel.com)", required: false },
		{ key: "projectId", label: "Project id", required: false },
		{ key: "fromDate", label: "First date, yyyy-mm-dd, defaults to 7 days ago", required: false },
		{ key: "toDate", label: "Last date, yyyy-mm-dd, defaults to today", required: false },
	],
	defaults: { host: "data.mixpanel.com" },
	auth: { default: "basic", modes: ["basic"], basicUser: "{username}" },
	streams: ["events"],
	stream: (ctx) => {
		if (ctx.stream !== "events") return unknownStream("mixpanel", ctx.stream, ["events"]);
		const today = new Date().toISOString().slice(0, 10);
		const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
		const from = ctx.since === undefined ? str(ctx.config, "fromDate") || weekAgo : formatSince(ctx.since, "date");
		return {
			path: "/api/2.0/export",
			query: { from_date: from, to_date: str(ctx.config, "toDate") || today, project_id: str(ctx.config, "projectId") },
			format: "ndjson",
			key: "$insert_id",
			map: (record) => {
				const { event, properties } = record as { event: string; properties?: Row };
				const { $insert_id, ...rest } = properties ?? {};
				return { $insert_id, event, ...rest };
			},
			incremental: { field: "properties.time" },
		};
	},
};

const segmentResources: Record<string, [string, string]> = {
	sources: ["/sources", "data.sources"],
	destinations: ["/destinations", "data.destinations"],
	warehouses: ["/warehouses", "data.warehouses"],
	tracking_plans: ["/tracking-plans", "data.trackingPlans"],
	users: ["/users", "data.users"],
	labels: ["/labels", "data.labels"],
};

export const segment: SourceSpec = {
	id: "segment",
	name: "Segment",
	description: "read sources, destinations, warehouses and tracking plans from the segment public api",
	category: "analytics",
	baseUrl: "https://{host}",
	fields: [{ key: "host", label: "Api host (api.segmentapis.com, eu1.api.segmentapis.com)", required: false }],
	defaults: { host: "api.segmentapis.com" },
	auth: { default: "bearer", modes: ["bearer"] },
	streams: Object.keys(segmentResources),
	stream: (ctx) => {
		const def = segmentResources[ctx.stream];
		if (!def) return unknownStream("segment", ctx.stream, Object.keys(segmentResources));
		return {
			path: def[0],
			recordPath: def[1],
			pagination: {
				type: "cursor",
				cursorPath: "data.pagination.next",
				cursorParam: "pagination.cursor",
				limit: 200,
				limitParam: "pagination.count",
			},
		};
	},
};

const amplitudeStreams: Record<string, [string, string]> = {
	events_list: ["/api/2/events/list", "data"],
	cohorts: ["/api/3/cohorts", "cohorts"],
	annotations: ["/api/2/annotations", "data"],
	taxonomy_events: ["/api/2/taxonomy/event", "data"],
};

export const amplitude: SourceSpec = {
	id: "amplitude",
	name: "Amplitude",
	description: "read event types, cohorts, annotations and the taxonomy from amplitude",
	category: "analytics",
	baseUrl: "https://{host}",
	fields: [
		{ key: "host", label: "Host (amplitude.com, analytics.eu.amplitude.com)", required: false },
		{ key: "apiKey", label: "Api key", required: true },
		{ key: "secretKey", label: "Secret key", required: true, secret: true },
	],
	defaults: { host: "amplitude.com" },
	auth: { default: "basic", modes: ["basic"], basicUser: "{apiKey}", basicPassword: "{secretKey}" },
	streams: Object.keys(amplitudeStreams),
	stream: (ctx) => {
		const def = amplitudeStreams[ctx.stream];
		if (!def) return unknownStream("amplitude", ctx.stream, Object.keys(amplitudeStreams));
		return { path: def[0], recordPath: def[1], key: ctx.stream === "events_list" ? "value" : "id" };
	},
};

export const datadog: SourceSpec = {
	id: "datadog",
	name: "Datadog",
	description: "read monitors, dashboards, incidents, users, hosts and slos from datadog",
	category: "observability",
	baseUrl: "https://api.{site}",
	fields: [
		{ key: "site", label: "Datadog site (datadoghq.com, datadoghq.eu, us5.datadoghq.com)", required: false },
		{ key: "appKey", label: "Application key", required: true, secret: true },
	],
	defaults: { site: "datadoghq.com" },
	auth: { default: "api-key", modes: ["api-key"], header: "dd-api-key" },
	streams: ["monitors", "dashboards", "incidents", "users", "hosts", "slos", "downtimes"],
	stream: (ctx) => {
		const headers = { "dd-application-key": need(ctx.config, "appKey") };
		const table: Record<string, () => StreamSpec> = {
			monitors: () => ({
				path: "/api/v1/monitor",
				headers,
				pagination: { type: "page", limit: 1000, limitParam: "page_size", pageParam: "page", start: 0 },
			}),
			dashboards: () => ({ path: "/api/v1/dashboard", headers, recordPath: "dashboards" }),
			incidents: () => ({
				path: "/api/v2/incidents",
				headers,
				recordPath: "data",
				map: attributes,
				pagination: { type: "offset", limit: 100, limitParam: "page[size]", offsetParam: "page[offset]" },
			}),
			users: () => ({
				path: "/api/v2/users",
				headers,
				recordPath: "data",
				map: attributes,
				pagination: { type: "page", limit: 100, limitParam: "page[size]", pageParam: "page[number]", start: 0 },
			}),
			hosts: () => ({
				path: "/api/v1/hosts",
				headers,
				recordPath: "host_list",
				pagination: { type: "offset", limit: 1000, limitParam: "count", offsetParam: "start" },
			}),
			slos: () => ({
				path: "/api/v1/slo",
				headers,
				recordPath: "data",
				pagination: { type: "offset", limit: 1000, limitParam: "limit", offsetParam: "offset" },
			}),
			downtimes: () => ({ path: "/api/v1/downtime", headers }),
		};
		const build = table[ctx.stream];
		if (!build) return unknownStream("datadog", ctx.stream, Object.keys(table));
		return build();
	},
};

const snowflakeValue = (type: string, value: unknown) => {
	if (value === null || value === undefined) return null;
	const text = String(value);
	if (type === "fixed" || type === "real") {
		const n = Number(text);
		return Number.isFinite(n) && Number.isSafeInteger(Math.trunc(n)) ? n : text;
	}
	if (type === "boolean") return text === "true" || text === "1";
	return text;
};

const snowflakeStatements: Record<string, string> = {
	tables:
		"select table_catalog, table_schema, table_name, table_type, row_count, bytes, created, last_altered from information_schema.tables where table_schema <> 'INFORMATION_SCHEMA'",
};

export const snowflake: SourceSpec = {
	id: "snowflake-rest",
	name: "Snowflake SQL API",
	description: "run a sql statement through the snowflake sql api and read every result partition",
	category: "warehouse",
	baseUrl: "https://{account}.snowflakecomputing.com",
	fields: [
		{ key: "account", label: "Account locator, for example xy12345.eu-west-1", required: true },
		{ key: "statement", label: "Sql statement for the query stream", required: false },
		{ key: "warehouse", label: "Warehouse", required: false },
		{ key: "database", label: "Database", required: false },
		{ key: "schema", label: "Schema", required: false },
		{ key: "role", label: "Role", required: false },
		{ key: "tokenType", label: "Token type (OAUTH or KEYPAIR_JWT)", required: false },
	],
	defaults: { tokenType: "OAUTH" },
	auth: { default: "bearer", modes: ["bearer", ...oauth], tokenUrl: "{baseUrl}/oauth/token-request" },
	streams: ["query", ...Object.keys(snowflakeStatements)],
	stream: (ctx) => {
		const statement = ctx.stream === "query" ? need(ctx.config, "statement") : snowflakeStatements[ctx.stream];
		if (!statement) return unknownStream("snowflake-rest", ctx.stream, ["query", ...Object.keys(snowflakeStatements)]);
		let names: string[] = [];
		let types: string[] = [];
		let partitions = 1;
		let handle = "";
		const optional = (key: string) => str(ctx.config, key) || undefined;
		return {
			path: "/api/v2/statements",
			method: "POST",
			headers: {
				"x-snowflake-authorization-token-type": str(ctx.config, "tokenType") || "OAUTH",
				accept: "application/json",
			},
			body: {
				statement,
				timeout: 120,
				warehouse: optional("warehouse"),
				database: optional("database"),
				schema: optional("schema"),
				role: optional("role"),
			},
			failIf: { path: "code", equals: "333334", messagePath: "message" },
			records: (data) => {
				const meta = getPath(data, "resultSetMetaData") as { rowType?: Row[]; partitionInfo?: unknown[] } | undefined;
				if (meta?.rowType) {
					names = meta.rowType.map((c) => String(c.name));
					types = meta.rowType.map((c) => String(c.type).toLowerCase());
					partitions = meta.partitionInfo?.length ?? 1;
					handle = String(getPath(data, "statementHandle") ?? handle);
				}
				return ((getPath(data, "data") as unknown[][] | undefined) ?? []).map((row) =>
					Object.fromEntries(row.map((value, i) => [names[i] ?? `column_${i}`, snowflakeValue(types[i] ?? "text", value)])),
				);
			},
			pagination: {
				type: "custom",
				next: (_data, info) =>
					info.page < partitions && handle
						? { url: `/api/v2/statements/${enc(handle)}?partition=${info.page}`, method: "GET" }
						: null,
			},
		};
	},
};

export const box: SourceSpec = {
	id: "box",
	name: "Box",
	description: "read folder contents, users, groups and enterprise events from box",
	category: "files",
	baseUrl: "https://api.box.com/2.0",
	fields: [
		{ key: "folderId", label: "Folder id, 0 is the root", required: false },
		{ key: "subjectType", label: "Subject type for client credentials (enterprise or user)", required: false },
		{ key: "subjectId", label: "Subject id for client credentials", required: false },
		{ key: "streamType", label: "Events stream type, for example admin_logs", required: false },
	],
	defaults: { folderId: "0", subjectType: "enterprise" },
	auth: {
		default: "oauth2-refresh",
		modes: ["oauth2-refresh", "oauth2-client-credentials", "bearer"],
		tokenUrl: "https://api.box.com/oauth2/token",
		authorizeUrl: "https://account.box.com/api/oauth2/authorize",
		tokenExtra: { box_subject_type: "{subjectType}", box_subject_id: "{subjectId}" },
	},
	streams: ["items", "users", "groups", "events"],
	stream: (ctx) => {
		const offset: PaginationSpec = { type: "offset", limit: 1000, limitParam: "limit", offsetParam: "offset" };
		if (ctx.stream === "items")
			return { path: `/folders/${enc(str(ctx.config, "folderId") || "0")}/items`, recordPath: "entries", pagination: offset };
		if (ctx.stream === "users") return { path: "/users", recordPath: "entries", pagination: offset };
		if (ctx.stream === "groups") return { path: "/groups", recordPath: "entries", pagination: offset };
		if (ctx.stream === "events")
			return {
				path: "/events",
				query: { stream_type: str(ctx.config, "streamType") || "admin_logs", limit: 500 },
				recordPath: "entries",
				key: "event_id",
				pagination: { type: "cursor", cursorPath: "next_stream_position", cursorParam: "stream_position" },
			};
		return unknownStream("box", ctx.stream, ["items", "users", "groups", "events"]);
	},
};

export const dropbox: SourceSpec = {
	id: "dropbox",
	name: "Dropbox",
	description: "list files and folders, shared links and the account from dropbox",
	category: "files",
	baseUrl: "https://api.dropboxapi.com/2",
	fields: [
		{ key: "path", label: "Folder path, empty for the root", required: false },
		{ key: "recursive", label: "List subfolders (true or false)", required: false },
	],
	auth: {
		default: "oauth2-refresh",
		modes: ["oauth2-refresh", "bearer"],
		tokenUrl: "https://api.dropboxapi.com/oauth2/token",
		authorizeUrl: "https://www.dropbox.com/oauth2/authorize",
		authorizeParams: { token_access_type: "offline" },
	},
	streams: ["files", "shared_links", "account"],
	stream: (ctx) => {
		if (ctx.stream === "files")
			return {
				path: "/files/list_folder",
				method: "POST",
				body: { path: str(ctx.config, "path"), recursive: str(ctx.config, "recursive") !== "false", limit: 2000 },
				recordPath: "entries",
				incremental: { field: "server_modified" },
				map: afterSince("server_modified", ctx.since),
				pagination: {
					type: "custom",
					next: (data) =>
						getPath(data, "has_more") === true
							? { url: "/2/files/list_folder/continue", method: "POST", body: { cursor: getPath(data, "cursor") } }
							: null,
				},
			};
		if (ctx.stream === "shared_links")
			return {
				path: "/sharing/list_shared_links",
				method: "POST",
				body: {},
				recordPath: "links",
				key: "url",
				pagination: { type: "cursor", cursorPath: "cursor", cursorParam: "cursor", in: "body", hasMorePath: "has_more" },
			};
		if (ctx.stream === "account") return { path: "/users/get_current_account", method: "POST", key: "account_id" };
		return unknownStream("dropbox", ctx.stream, ["files", "shared_links", "account"]);
	},
};

export const googleDrive: SourceSpec = {
	id: "google-drive",
	name: "Google Drive",
	description: "list files, shared drives and permissions from google drive, incremental on modifiedTime",
	category: "files",
	baseUrl: "https://www.googleapis.com/drive/v3",
	fields: [
		{ key: "query", label: "Drive search query for the files stream", required: false },
		{ key: "fileId", label: "File id for the permissions stream", required: false },
	],
	auth: {
		default: "oauth2-refresh",
		modes: ["oauth2-refresh", "jwt-bearer", "bearer"],
		...google,
		authorizeScope: "https://www.googleapis.com/auth/drive.readonly",
	},
	streams: ["files", "drives", "permissions"],
	stream: (ctx) => {
		const next: PaginationSpec = { type: "cursor", cursorPath: "nextPageToken", cursorParam: "pageToken" };
		if (ctx.stream === "files") {
			const clauses = [str(ctx.config, "query"), ctx.since === undefined ? "" : `modifiedTime > '${isoSince(ctx.since)}'`].filter(Boolean);
			return {
				path: "/files",
				query: {
					pageSize: 1000,
					orderBy: "modifiedTime",
					q: clauses.join(" and ") || undefined,
					supportsAllDrives: "true",
					includeItemsFromAllDrives: "true",
					fields: "nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,trashed,parents,webViewLink,owners(emailAddress))",
				},
				recordPath: "files",
				pagination: next,
				incremental: { field: "modifiedTime" },
			};
		}
		if (ctx.stream === "drives")
			return { path: "/drives", query: { pageSize: 100 }, recordPath: "drives", pagination: next };
		if (ctx.stream === "permissions")
			return {
				path: `/files/${enc(need(ctx.config, "fileId"))}/permissions`,
				query: { pageSize: 100, supportsAllDrives: "true", fields: "nextPageToken,permissions(id,type,role,emailAddress,domain)" },
				recordPath: "permissions",
				pagination: next,
			};
		return unknownStream("google-drive", ctx.stream, ["files", "drives", "permissions"]);
	},
};

const dynamicsKeys: Record<string, string> = {
	accounts: "accountid",
	contacts: "contactid",
	leads: "leadid",
	opportunities: "opportunityid",
	incidents: "incidentid",
	systemusers: "systemuserid",
	tasks: "activityid",
	campaigns: "campaignid",
	products: "productid",
	salesorders: "salesorderid",
	invoices: "invoiceid",
};

const dynamicsEntities = ["accounts", "contacts", "leads", "opportunities", "incidents", "systemusers", "tasks", "campaigns", "products", "salesorders", "invoices"];

export const dynamics: SourceSpec = {
	id: "dynamics-365",
	name: "Microsoft Dynamics 365",
	description: "read dataverse tables from dynamics 365 sales and customer service, incremental on modifiedon",
	category: "crm",
	baseUrl: "https://{host}/api/data/{apiVersion}",
	fields: [
		{ key: "host", label: "Environment host, for example contoso.crm.dynamics.com", required: true },
		{ key: "tenantId", label: "Directory tenant id", required: false },
		{ key: "entitySet", label: "Entity set name for the custom stream", required: false },
		{ key: "primaryKey", label: "Primary key column for the custom stream", required: false },
	],
	defaults: { apiVersion: "v9.2" },
	auth: {
		default: "oauth2-client-credentials",
		modes: ["oauth2-client-credentials", "oauth2-refresh", "bearer"],
		tokenUrl: "https://login.microsoftonline.com/{tenantId}/oauth2/v2.0/token",
		scope: "https://{host}/.default",
	},
	streams: [...dynamicsEntities, "custom"],
	stream: (ctx) => {
		const set = ctx.stream === "custom" ? need(ctx.config, "entitySet") : ctx.stream;
		if (ctx.stream !== "custom" && !dynamicsEntities.includes(ctx.stream))
			return unknownStream("dynamics-365", ctx.stream, [...dynamicsEntities, "custom"]);
		return {
			path: `/${enc(set)}`,
			headers: { prefer: "odata.maxpagesize=5000", "odata-version": "4.0" },
			query: {
				$orderby: "modifiedon asc",
				$filter: ctx.since === undefined ? undefined : `modifiedon gt ${isoSince(ctx.since)}`,
			},
			recordPath: "value",
			drop: ["@odata.etag"],
			pagination: { type: "next-url", nextPath: "['@odata.nextLink']" },
			incremental: { field: "modifiedon" },
			key: dynamicsKeys[ctx.stream] ?? (str(ctx.config, "primaryKey") || "id"),
		};
	},
};

const marketoAssets: Record<string, string> = {
	emails: "/asset/v1/emails.json",
	programs: "/asset/v1/programs.json",
	forms: "/asset/v1/forms.json",
	landing_pages: "/asset/v1/landingPages.json",
};

export const marketo: SourceSpec = {
	id: "marketo",
	name: "Marketo",
	description: "read emails, programs, forms, landing pages, lists, campaigns and leads from marketo",
	category: "marketing",
	baseUrl: "https://{munchkinId}.mktorest.com/rest",
	fields: [
		{ key: "munchkinId", label: "Munchkin id, for example 123-ABC-456", required: true },
		{ key: "filterType", label: "Lead filter field for the leads stream", required: false },
		{ key: "filterValues", label: "Lead filter values, comma separated", required: false },
	],
	defaults: { filterType: "email" },
	auth: {
		default: "oauth2-client-credentials",
		modes: ["oauth2-client-credentials", "bearer"],
		tokenUrl: "https://{munchkinId}.mktorest.com/identity/oauth/token",
	},
	streams: [...Object.keys(marketoAssets), "lists", "campaigns", "leads"],
	stream: (ctx) => {
		const failIf = { path: "success", equals: false, messagePath: "errors[0].message" };
		const token: PaginationSpec = { type: "cursor", cursorPath: "nextPageToken", cursorParam: "nextPageToken", hasMorePath: "moreResult" };
		const path = marketoAssets[ctx.stream];
		if (path)
			return {
				path,
				failIf,
				recordPath: "result",
				pagination: { type: "offset", limit: 200, limitParam: "maxReturn", offsetParam: "offset" },
			};
		if (ctx.stream === "lists" || ctx.stream === "campaigns")
			return { path: `/v1/${ctx.stream}.json`, failIf, recordPath: "result", pagination: token };
		if (ctx.stream === "leads")
			return {
				path: "/v1/leads.json",
				query: { filterType: str(ctx.config, "filterType"), filterValues: need(ctx.config, "filterValues") },
				failIf,
				recordPath: "result",
				pagination: token,
			};
		return unknownStream("marketo", ctx.stream, [...Object.keys(marketoAssets), "lists", "campaigns", "leads"]);
	},
};

const brazeStreams: Record<string, { path: string; record: string; paged: boolean; edited?: boolean }> = {
	campaigns: { path: "/campaigns/list", record: "campaigns", paged: true, edited: true },
	canvases: { path: "/canvas/list", record: "canvases", paged: true, edited: true },
	segments: { path: "/segments/list", record: "segments", paged: true },
	events: { path: "/events/list", record: "events", paged: true },
	content_blocks: { path: "/content_blocks/list", record: "content_blocks", paged: false },
	email_templates: { path: "/templates/email/list", record: "templates", paged: false },
};

export const braze: SourceSpec = {
	id: "braze",
	name: "Braze",
	description: "read campaigns, canvases, segments, custom events, content blocks and email templates from braze",
	category: "marketing",
	baseUrl: "https://{endpoint}",
	fields: [{ key: "endpoint", label: "Rest endpoint, for example rest.iad-01.braze.com", required: true }],
	auth: { default: "bearer", modes: ["bearer"] },
	streams: Object.keys(brazeStreams),
	stream: (ctx) => {
		const def = brazeStreams[ctx.stream];
		if (!def) return unknownStream("braze", ctx.stream, Object.keys(brazeStreams));
		return {
			path: def.path,
			query: {
				sort_direction: "asc",
				"last_edit.time[gt]": def.edited && ctx.since !== undefined ? isoSince(ctx.since) : undefined,
			},
			recordPath: def.record,
			incremental: def.edited ? { field: "last_edited" } : undefined,
			pagination: def.paged
				? { type: "page", limit: 100, pageParam: "page", start: 0 }
				: { type: "offset", limit: 1000, limitParam: "limit", offsetParam: "offset" },
		};
	},
};

const klaviyoStreams: Record<string, { path: string; since?: string; filter?: string; sort?: string; size?: number }> = {
	profiles: { path: "/profiles", since: "updated", size: 100 },
	lists: { path: "/lists" },
	segments: { path: "/segments" },
	campaigns: { path: "/campaigns", filter: "equals(messages.channel,'email')" },
	flows: { path: "/flows" },
	metrics: { path: "/metrics" },
	templates: { path: "/templates" },
	events: { path: "/events", since: "datetime", sort: "datetime", size: 200 },
};

export const klaviyo: SourceSpec = {
	id: "klaviyo",
	name: "Klaviyo",
	description: "read profiles, lists, segments, campaigns, flows, metrics, templates and events from klaviyo",
	category: "marketing",
	baseUrl: "https://a.klaviyo.com/api",
	fields: [{ key: "revision", label: "Api revision, for example 2024-10-15", required: false }],
	defaults: { revision: "2024-10-15" },
	auth: {
		default: "api-key",
		modes: ["api-key", "bearer", ...oauth],
		header: "authorization",
		prefix: "Klaviyo-API-Key ",
		tokenUrl: "https://a.klaviyo.com/oauth/token",
		tokenAuth: "basic",
	},
	streams: Object.keys(klaviyoStreams),
	stream: (ctx) => {
		const def = klaviyoStreams[ctx.stream];
		if (!def) return unknownStream("klaviyo", ctx.stream, Object.keys(klaviyoStreams));
		const clauses = [def.filter, def.since && ctx.since !== undefined ? `greater-than(${def.since},${isoSince(ctx.since)})` : ""].filter(Boolean);
		return {
			path: def.path,
			headers: { revision: str(ctx.config, "revision") || "2024-10-15", accept: "application/json" },
			query: {
				filter: clauses.length > 1 ? `and(${clauses.join(",")})` : clauses[0],
				sort: def.sort,
				"page[size]": def.size,
			},
			recordPath: "data",
			map: attributes,
			pagination: { type: "next-url", nextPath: "links.next" },
			incremental: def.since ? { field: `attributes.${def.since}` } : undefined,
		};
	},
};

const greenhouseStreams: Record<string, boolean> = {
	candidates: true,
	applications: true,
	jobs: true,
	offers: true,
	users: true,
	departments: false,
	offices: false,
	sources: false,
	rejection_reasons: false,
	scheduled_interviews: true,
};

export const greenhouse: SourceSpec = {
	id: "greenhouse",
	name: "Greenhouse",
	description: "read candidates, applications, jobs, offers, users and setup data from the greenhouse harvest api",
	category: "hr",
	baseUrl: "https://harvest.greenhouse.io/v1",
	fields: [],
	auth: { default: "basic", modes: ["basic"], basicUser: "{token}", basicPassword: "" },
	streams: Object.keys(greenhouseStreams),
	stream: (ctx) => {
		const since = greenhouseStreams[ctx.stream];
		if (since === undefined) return unknownStream("greenhouse", ctx.stream, Object.keys(greenhouseStreams));
		return {
			path: `/${ctx.stream}`,
			query: {
				per_page: 500,
				updated_after: since && ctx.since !== undefined ? isoSince(ctx.since) : undefined,
			},
			pagination: { type: "link-header" },
			incremental: since ? { field: "updated_at" } : undefined,
		};
	},
};

export const bamboohr: SourceSpec = {
	id: "bamboohr",
	name: "BambooHR",
	description: "read the employee directory, custom reports, time off requests, fields and users from bamboohr",
	category: "hr",
	baseUrl: "https://api.bamboohr.com/api/gateway.php/{company}/v1",
	fields: [
		{ key: "company", label: "Company subdomain", required: true },
		{ key: "reportId", label: "Report id for the report stream", required: false },
		{ key: "start", label: "First date for time off requests, yyyy-mm-dd", required: false },
		{ key: "end", label: "Last date for time off requests, yyyy-mm-dd", required: false },
	],
	auth: { default: "basic", modes: ["basic"], basicUser: "{token}", basicPassword: "x" },
	streams: ["directory", "report", "time_off_requests", "fields", "users"],
	stream: tableOf("bamboohr", {
		directory: () => ({ path: "/employees/directory", headers: { accept: "application/json" }, recordPath: "employees" }),
		report: (ctx) => ({
			path: `/reports/${enc(need(ctx.config, "reportId"))}`,
			query: { format: "JSON" },
			headers: { accept: "application/json" },
			recordPath: "employees",
		}),
		time_off_requests: (ctx) => ({
			path: "/time_off/requests/",
			query: {
				start: str(ctx.config, "start") || new Date(Date.now() - 365 * 86400_000).toISOString().slice(0, 10),
				end: str(ctx.config, "end") || new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10),
			},
			headers: { accept: "application/json" },
		}),
		fields: () => ({ path: "/meta/fields", headers: { accept: "application/json" } }),
		users: () => ({ path: "/meta/users", headers: { accept: "application/json" }, records: objectRows }),
	}),
};

const squareStreams: Record<string, { path: string; record: string; since?: string; method?: "POST" }> = {
	customers: { path: "/v2/customers", record: "customers", since: "updated_at" },
	payments: { path: "/v2/payments", record: "payments" },
	refunds: { path: "/v2/refunds", record: "refunds" },
	locations: { path: "/v2/locations", record: "locations" },
	orders: { path: "/v2/orders/search", record: "orders", method: "POST" },
	catalog: { path: "/v2/catalog/list", record: "objects" },
	team_members: { path: "/v2/team-members/search", record: "team_members", method: "POST" },
};

export const square: SourceSpec = {
	id: "square",
	name: "Square",
	description: "read customers, payments, refunds, orders, locations, catalog and team members from square",
	category: "payments",
	baseUrl: "https://connect.squareup.com",
	fields: [{ key: "locationIds", label: "Location ids for orders, comma separated", required: false }],
	auth: {
		default: "bearer",
		modes: ["bearer", "oauth2-refresh"],
		tokenUrl: "https://connect.squareup.com/oauth2/token",
		authorizeUrl: "https://connect.squareup.com/oauth2/authorize",
	},
	streams: Object.keys(squareStreams),
	stream: (ctx) => {
		const def = squareStreams[ctx.stream];
		if (!def) return unknownStream("square", ctx.stream, Object.keys(squareStreams));
		const locations = list(ctx.config, "locationIds", "");
		if (def.method === "POST")
			return {
				path: def.path,
				method: "POST",
				body: ctx.stream === "orders" ? { location_ids: locations, limit: 500 } : { limit: 100 },
				recordPath: def.record,
				pagination: { type: "cursor", cursorPath: "cursor", cursorParam: "cursor", in: "body" },
			};
		return {
			path: def.path,
			query: { begin_time: ctx.stream === "payments" && ctx.since !== undefined ? isoSince(ctx.since) : undefined },
			recordPath: def.record,
			pagination: def.record === "locations" ? undefined : { type: "cursor", cursorPath: "cursor", cursorParam: "cursor" },
			incremental: ctx.stream === "payments" ? { field: "updated_at" } : def.since ? { field: def.since } : undefined,
		};
	},
};

const sendgridStreams: Record<string, [string, string]> = {
	lists: ["/v3/marketing/lists", "result"],
	segments: ["/v3/marketing/segments/2.0", "results"],
	singlesends: ["/v3/marketing/singlesends", "result"],
	templates: ["/v3/templates?generations=dynamic", "result"],
	suppression_bounces: ["/v3/suppression/bounces", ""],
	suppression_blocks: ["/v3/suppression/blocks", ""],
};

export const sendgrid: SourceSpec = {
	id: "sendgrid",
	name: "SendGrid",
	description: "read marketing lists, segments, single sends, templates and suppressions from sendgrid",
	category: "marketing",
	baseUrl: "https://api.sendgrid.com",
	fields: [],
	auth: { default: "bearer", modes: ["bearer"] },
	streams: Object.keys(sendgridStreams),
	stream: (ctx) => {
		const def = sendgridStreams[ctx.stream];
		if (!def) return unknownStream("sendgrid", ctx.stream, Object.keys(sendgridStreams));
		const suppression = ctx.stream.startsWith("suppression");
		const [path, query] = def[0].split("?");
		return {
			path,
			query: Object.fromEntries(new URLSearchParams(query ?? "")),
			recordPath: def[1] || undefined,
			key: suppression ? "email" : "id",
			pagination: suppression
				? { type: "offset", limit: 500, limitParam: "limit", offsetParam: "offset" }
				: { type: "next-url", nextPath: "_metadata.next" },
		};
	},
};

export const calendly: SourceSpec = {
	id: "calendly",
	name: "Calendly",
	description: "read event types, scheduled events and organization members from calendly",
	category: "scheduling",
	baseUrl: "https://api.calendly.com",
	fields: [
		{ key: "organization", label: "Organization uri", required: true },
		{ key: "user", label: "User uri for event types", required: false },
	],
	auth: {
		default: "bearer",
		modes: ["bearer", "oauth2-refresh"],
		tokenUrl: "https://auth.calendly.com/oauth/token",
		authorizeUrl: "https://auth.calendly.com/oauth/authorize",
	},
	streams: ["event_types", "scheduled_events", "members"],
	stream: (ctx) => {
		const organization = need(ctx.config, "organization");
		const next: PaginationSpec = { type: "next-url", nextPath: "pagination.next_page" };
		if (ctx.stream === "event_types")
			return {
				path: "/event_types",
				query: { organization, user: str(ctx.config, "user") || undefined, count: 100 },
				recordPath: "collection",
				key: "uri",
				pagination: next,
			};
		if (ctx.stream === "scheduled_events")
			return {
				path: "/scheduled_events",
				query: {
					organization,
					count: 100,
					sort: "start_time:asc",
					min_start_time: ctx.since === undefined ? undefined : isoSince(ctx.since),
				},
				recordPath: "collection",
				key: "uri",
				pagination: next,
				incremental: { field: "start_time" },
			};
		if (ctx.stream === "members")
			return {
				path: "/organization_memberships",
				query: { organization, count: 100 },
				recordPath: "collection",
				key: "uri",
				pagination: next,
			};
		return unknownStream("calendly", ctx.stream, ["event_types", "scheduled_events", "members"]);
	},
};

export const typeform: SourceSpec = {
	id: "typeform",
	name: "Typeform",
	description: "read forms and the responses to one form from typeform, incremental on submitted_at",
	category: "forms",
	baseUrl: "https://api.typeform.com",
	fields: [{ key: "formId", label: "Form id for the responses stream", required: false }],
	auth: { default: "bearer", modes: ["bearer", "oauth2-refresh"], tokenUrl: "https://api.typeform.com/oauth/token", authorizeUrl: "https://api.typeform.com/oauth/authorize" },
	streams: ["forms", "responses"],
	stream: (ctx) => {
		if (ctx.stream === "forms")
			return { path: "/forms", recordPath: "items", pagination: { type: "page", limit: 200, limitParam: "page_size", pageParam: "page", start: 1 } };
		if (ctx.stream !== "responses") return unknownStream("typeform", ctx.stream, ["forms", "responses"]);
		return {
			path: `/forms/${enc(need(ctx.config, "formId"))}/responses`,
			query: {
				sort: "submitted_at,asc",
				page_size: 1000,
				since: ctx.since === undefined ? undefined : isoSince(ctx.since),
			},
			recordPath: "items",
			key: "response_id",
			pagination: {
				type: "custom",
				next: (data, info) => {
					const items = (getPath(data, "items") as Row[] | undefined) ?? [];
					const last = items[items.length - 1]?.token;
					if (items.length < 1000 || !last) return null;
					const url = new URL(info.url);
					url.searchParams.set("after", String(last));
					return { url: url.toString() };
				},
			},
			incremental: { field: "submitted_at" },
		};
	},
};

export const smartsheet: SourceSpec = {
	id: "smartsheet",
	name: "Smartsheet",
	description: "list sheets and read one sheet as rows with its column titles as the header",
	category: "files",
	baseUrl: "https://api.smartsheet.com/2.0",
	fields: [{ key: "sheetId", label: "Sheet id for the rows stream", required: false }],
	auth: { default: "bearer", modes: ["bearer", "oauth2-refresh"], tokenUrl: "https://api.smartsheet.com/2.0/token", authorizeUrl: "https://app.smartsheet.com/b/authorize" },
	streams: ["sheets", "rows"],
	stream: (ctx) => {
		if (ctx.stream === "sheets")
			return {
				path: "/sheets",
				recordPath: "data",
				pagination: { type: "page", limit: 100, limitParam: "pageSize", pageParam: "page", start: 1 },
			};
		if (ctx.stream !== "rows") return unknownStream("smartsheet", ctx.stream, ["sheets", "rows"]);
		return {
			path: `/sheets/${enc(need(ctx.config, "sheetId"))}`,
			query: { pageSize: 500 },
			records: (data) => {
				const columns = new Map<number, string>();
				for (const c of (getPath(data, "columns") as Row[] | undefined) ?? []) columns.set(Number(c.id), String(c.title));
				return ((getPath(data, "rows") as Row[] | undefined) ?? []).map((row) => {
					const out: Row = { id: row.id, row_number: row.rowNumber, modified_at: row.modifiedAt };
					for (const cell of (row.cells as Row[] | undefined) ?? [])
						out[columns.get(Number(cell.columnId)) ?? String(cell.columnId)] = cell.value ?? null;
					return out;
				});
			},
			pagination: { type: "page", limit: 500, pageParam: "page", start: 1 },
		};
	},
};

export const zoom: SourceSpec = {
	id: "zoom",
	name: "Zoom",
	description: "read users, meetings, recordings and groups from the zoom api",
	category: "communication",
	baseUrl: "https://api.zoom.us/v2",
	fields: [
		{ key: "accountId", label: "Account id for server to server oauth", required: false },
		{ key: "userId", label: "User id for meetings and recordings, me by default", required: false },
	],
	auth: {
		default: "oauth2-client-credentials",
		modes: ["oauth2-client-credentials", "oauth2-refresh", "bearer"],
		tokenUrl: "https://zoom.us/oauth/token",
		tokenAuth: "basic",
		tokenExtra: { grant_type: "account_credentials", account_id: "{accountId}" },
	},
	streams: ["users", "meetings", "recordings", "groups"],
	stream: (ctx) => {
		const next: PaginationSpec = { type: "cursor", cursorPath: "next_page_token", cursorParam: "next_page_token" };
		const user = enc(str(ctx.config, "userId") || "me");
		const table: Record<string, StreamSpec> = {
			users: { path: "/users", query: { page_size: 300 }, recordPath: "users", pagination: next },
			meetings: { path: `/users/${user}/meetings`, query: { page_size: 300, type: "scheduled" }, recordPath: "meetings", pagination: next },
			recordings: { path: `/users/${user}/recordings`, query: { page_size: 300 }, recordPath: "meetings", key: "uuid", pagination: next },
			groups: { path: "/groups", recordPath: "groups" },
		};
		return table[ctx.stream] ?? unknownStream("zoom", ctx.stream, Object.keys(table));
	},
};

export const extraSources: SourceSpec[] = [
	zoho,
	quickbooks,
	xero,
	netsuite,
	workday,
	googleAnalytics,
	googleAds,
	metaAds,
	mixpanel,
	segment,
	amplitude,
	datadog,
	snowflake,
	box,
	dropbox,
	googleDrive,
	dynamics,
	marketo,
	braze,
	klaviyo,
	greenhouse,
	bamboohr,
	square,
	sendgrid,
	calendly,
	typeform,
	smartsheet,
	zoom,
];

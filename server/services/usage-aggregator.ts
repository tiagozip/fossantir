import { kvGet, kvSet } from "../db";
import { authorize, readabilityFor } from "../lib/access";
import { buildRuns } from "../lib/build-runs";
import {
	byRid,
	files,
	org,
	type Resource,
	resources,
	transactions,
	objectTypeDefs,
} from "../lib/store";
import { json, type Service } from "../router";

const enrollmentRid = "ri.control-panel.main.enrollment.fossantir";
const dayMs = 86_400_000;

const prefix = "/usage-aggregator/api";
const projectUsagePath = /^\/projects\/([^/]+)\/usage$/;

const durationSeconds = (startedAt: string, finishedAt: string) => {
	const seconds = (Date.parse(finishedAt) - Date.parse(startedAt)) / 1000;
	return Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
};

const measuredRuns = () => buildRuns.filter(run => run.finishedAt && !["WAITING", "RUNNING"].includes(run.status));

const totals = (datasetRids: Set<string>) => ({
	computeSeconds: measuredRuns()
		.filter((run) => datasetRids.has(run.datasetRid))
		.reduce((total, run) => total + durationSeconds(run.startedAt, run.finishedAt), 0),
	computeCostInCents: 0,
	storageBytes: files.reduce(
		(total, file) =>
			total + (datasetRids.has(file.datasetRid) ? file.sizeBytes : 0),
		0,
	),
	storageCostInCents: 0,
	aipTokens: 0,
	aipCostInCents: 0,
});

const metricsResponse = async () => {
	const readable = await readabilityFor();
	return {
		series: [],
		totals: totals(
			new Set(
				resources
					.filter((resource) => resource.type === "dataset" && readable(resource.rid))
					.map((resource) => resource.rid),
			),
		),
	};
};

const readableUsageEvents = async (start: number, end: number) => {
	const readable = await readabilityFor();
	return usageEvents(start, end).filter((event) => readable(event.resource));
};

const projectUsageResponse = async (projectRid: string) => {
	const readable = await readabilityFor();
	const datasetRids = new Set<string>();
	if (byRid(projectRid)?.type === "compass-project" && readable(projectRid)) {
		for (const resource of resources) {
			if (resource.type !== "dataset" || !readable(resource.rid)) continue;
			const seen = new Set<string>();
			let parent = resource.parent;
			while (parent && !seen.has(parent)) {
				if (parent === projectRid) {
					datasetRids.add(resource.rid);
					break;
				}
				seen.add(parent);
				parent = byRid(parent)?.parent ?? null;
			}
		}
	}
	return { projectRid, usage: [], totals: totals(datasetRids) };
};

const projectOf = (resource: Resource) => {
	const seen = new Set<string>();
	let cursor: Resource | undefined = resource;
	while (cursor && !seen.has(cursor.rid)) {
		if (cursor.type === "compass-project") return cursor.rid;
		seen.add(cursor.rid);
		cursor = cursor.parent ? byRid(cursor.parent) : undefined;
	}
	return undefined;
};

const usageCategoryNames: Record<string, string> = {
	TRANSFORMS: "Transforms",
	CATALOG_STORAGE: "Catalog storage",
	PHONOGRAPH_STORAGE: "Ontology volume",
};

type UsageEvent = {
	dimension: "FOUNDRY_COMPUTE" | "FOUNDRY_STORAGE" | "FOUNDRY_ONTOLOGY";
	category: string;
	project: string;
	resource: string;
	day: number;
	amount: number;
};

const dayOf = (iso: string) => Math.floor(Date.parse(iso) / dayMs) * dayMs;

export const usageEvents = (start: number, end: number): UsageEvent[] => {
	const events: UsageEvent[] = [];
	const datasets = resources.filter((r) => r.type === "dataset");
	const ontologyDatasetRids = new Set(
		objectTypeDefs.map((o) => o.datasetRid)
	);
	for (const dataset of datasets) {
		const project = projectOf(dataset);
		if (!project) continue;
		const bytes = files
			.filter((f) => f.datasetRid === dataset.rid)
			.reduce((total, f) => total + f.sizeBytes, 0);
		const runtimeRuns = buildRuns.filter(
			(run) => run.datasetRid === dataset.rid && run.status !== "WAITING",
		);
		const runtimeTransactions = new Set(
			runtimeRuns
				.map((run) => run.transactionRid)
				.filter((rid): rid is string => typeof rid === "string"),
		);
		const seedRuns = transactions
			.filter(
				(txn) =>
					txn.datasetRid === dataset.rid &&
					txn.status === "COMMITTED" &&
					!runtimeTransactions.has(txn.rid),
			)
			.map((txn) => ({
				startedAt: txn.startedAt,
				finishedAt: txn.closedAt ?? txn.startedAt,
			}));
		for (const run of [...runtimeRuns, ...seedRuns]) {
			const finishedAt = run.finishedAt ?? run.startedAt;
			const day = dayOf(finishedAt);
			if (day < dayOf(new Date(start).toISOString()) || day > end) continue;
			const wall = Math.max(
				1,
				(Date.parse(finishedAt) - Date.parse(run.startedAt)) / 1000,
			);
			events.push({
				dimension: "FOUNDRY_COMPUTE",
				category: "TRANSFORMS",
				project,
				resource: dataset.rid,
				day,
				amount: Math.round(Math.max(wall, 30) * 4 + bytes / 256),
			});
		}
		const created = dayOf(dataset.createdAt);
		for (
			let day = Math.max(created, dayOf(new Date(start).toISOString()));
			day <= end;
			day += dayMs
		) {
			events.push({
				dimension: "FOUNDRY_STORAGE",
				category: "CATALOG_STORAGE",
				project,
				resource: dataset.rid,
				day,
				amount: bytes / 1e9 / 30,
			});
			if (ontologyDatasetRids.has(dataset.rid)) {
				events.push({
					dimension: "FOUNDRY_ONTOLOGY",
					category: "PHONOGRAPH_STORAGE",
					project,
					resource: dataset.rid,
					day,
					amount: bytes / 1e9 / 30,
				});
			}
		}
	}
	return events;
};

type ProjectAttribution = { project?: string | { project?: string } };

const attributedProject = (attribution?: ProjectAttribution) =>
	typeof attribution?.project === "string"
		? attribution.project
		: attribution?.project?.project;

type SummaryRequest = {
	aggregation?: string[];
	filter?: {
		invoicedDimension?: string[];
		summaryAttribution?: ProjectAttribution[];
		category?: string[];
		usageAccount?: string[];
	};
	fromRowInclusive?: number;
	toRowInclusive?: number;
	limit?: number;
	timeBucketRange?: {
		bucketPeriod?: string;
		range?: { startInclusive?: string; endInclusive?: string };
	};
	granularResources?: Array<{ type: string; compassResource?: string }>;
};

const exactStep = 2 ** 32;
const exact = (amount: number) => Math.round(amount * exactStep) / exactStep;

const bucketKey = (day: number, period: string | undefined) => {
	const date = new Date(day);
	if (period === "MONTHLY")
		return new Date(
			Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1),
		).toISOString();
	if (period === "WEEKLY")
		return new Date(day - ((date.getUTCDay() + 6) % 7) * dayMs).toISOString();
	return date.toISOString();
};

const localUnitPrices: Record<UsageEvent["dimension"], number> = {
	FOUNDRY_COMPUTE: 0.001,
	FOUNDRY_STORAGE: 0.025,
	FOUNDRY_ONTOLOGY: 0.05,
};

type TableOptions = {
	projectScope?: string;
	dimension?: string;
	granular: boolean;
	ranked: boolean;
	unitPrices?: Partial<typeof localUnitPrices>;
};

const invalidTableRequest = () =>
	json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);

const validRanks = (from: number, to: number) =>
	Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 1 && to >= from;

const usageTable = async (req: SummaryRequest, options: TableOptions) => {
	const { projectScope, dimension, granular, ranked, unitPrices } = options;
	const from = req.fromRowInclusive ?? 1;
	const to = req.toRowInclusive ?? req.limit ?? Math.max(50, from);
	if (ranked && !validRanks(from, to)) return invalidTableRequest();
	const start = Date.parse(
		req.timeBucketRange?.range?.startInclusive ??
			new Date(Date.now() - 30 * dayMs).toISOString(),
	);
	const end = Date.parse(
		req.timeBucketRange?.range?.endInclusive ?? new Date().toISOString(),
	);
	if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 3660 * dayMs)
		return invalidTableRequest();
	const keep = new Set(req.aggregation ?? []);
	const dims = req.filter?.invoicedDimension ?? [];
	const projects = (req.filter?.summaryAttribution ?? []).map(attributedProject);
	const categories = req.filter?.category ?? [];
	const accounts = req.filter?.usageAccount ?? [];
	const accountRidForProject = accounts.length || keep.has("KEEP_USAGE_ACCOUNT")
		? (await import("./resource-policy-manager")).accountRidForProject
		: undefined;
	const granularRids = req.granularResources && new Set(req.granularResources.flatMap((resource) =>
		resource.type === "compassResource" && resource.compassResource
			? [resource.compassResource]
			: [],
	));
	const rows = new Map<string, Record<string, unknown> & {
		usage: { total: number; timeseries: Record<string, number> };
	}>();
	for (const event of await readableUsageEvents(start, end)) {
		if (dimension && event.dimension !== dimension) continue;
		if (dims.length && !dims.includes(event.dimension)) continue;
		if (projects.length && !projects.includes(event.project)) continue;
		if (projectScope && event.project !== projectScope) continue;
		if (categories.length && !categories.includes(event.category)) continue;
		if (granularRids && !granularRids.has(event.resource)) continue;
		const account = accountRidForProject?.(event.project);
		if (accounts.length && (!account || !accounts.includes(account))) continue;
		const row: Record<string, unknown> = {};
		if (granular || granularRids)
			row.granularAttribution = {
				type: "compassResource",
				compassResource: event.resource,
			};
		if (keep.has("KEEP_INVOICED_DIMENSION"))
			row.invoicedDimension = event.dimension;
		if (keep.has("KEEP_SUMMARY_ATTRIBUTION"))
			row.summaryAttribution = { type: "project", project: event.project };
		if (keep.has("KEEP_USAGE_ACCOUNT")) row.usageAccount = account;
		if (keep.has("KEEP_CATEGORY"))
			row.categoryV2 = {
				id: event.category,
				defaultDisplayName:
					usageCategoryNames[event.category] ?? event.category,
			};
		const key = JSON.stringify(row);
		const existing = rows.get(key) ?? {
			...row,
			usage: { total: 0, timeseries: {} as Record<string, number> },
		};
		const usage = existing.usage;
		const rate = unitPrices ? unitPrices[event.dimension] ?? localUnitPrices[event.dimension] : 1;
		const amount = exact(event.amount * rate);
		usage.total += amount;
		if (keep.has("KEEP_TIMESERIES")) {
			const bucket = bucketKey(event.day, req.timeBucketRange?.bucketPeriod);
			usage.timeseries[bucket] = (usage.timeseries[bucket] ?? 0) + amount;
		}
		rows.set(key, existing);
	}
	const entries = [...rows.values()];
	return json({ rows: ranked ? entries.sort((a, b) => b.usage.total - a.usage.total).slice(from - 1, to) : entries });
};

type TopResourcesRequest = {
	fromResourceInclusive?: number;
	toResourceInclusive?: number;
	rankWindow?: string;
	startDate?: string;
	filter?: {
		invoicedDimension?: string;
		category?: string;
		summaryAttribution?: ProjectAttribution;
	};
};

const topResources = async (req: TopResourcesRequest, projectScope?: string) => {
	const from = req.fromResourceInclusive ?? 1;
	const to = req.toResourceInclusive ?? Math.max(50, from);
	const window = req.rankWindow?.match(/^LAST_(\d+)_(DAYS|WEEKS|MONTHS)$/);
	const days = window ? Number(window[1]) * (window[2] === "MONTHS" ? 30 : window[2] === "WEEKS" ? 7 : 1) : 60;
	const end = Date.now();
	const start = req.startDate ? Date.parse(req.startDate) : end - days * dayMs;
	if (!validRanks(from, to) || !Number.isFinite(start) || start > end || end - start > 3660 * dayMs)
		return invalidTableRequest();
	const dimension = req.filter?.invoicedDimension ?? "FOUNDRY_COMPUTE";
	const project = attributedProject(req.filter?.summaryAttribution);
	const totalsByResource = new Map<string, number>();
	for (const event of await readableUsageEvents(start, end)) {
		if (projectScope && event.project !== projectScope) continue;
		if (project && event.project !== project) continue;
		if (event.dimension !== dimension) continue;
		if (req.filter?.category && event.category !== req.filter.category)
			continue;
		totalsByResource.set(
			event.resource,
			(totalsByResource.get(event.resource) ?? 0) + event.amount,
		);
	}
	return json({
		granularAttributions: Object.fromEntries(
			[...totalsByResource.entries()]
				.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
				.slice(from - 1, to)
				.map(([rid], index) => [
					String(index + from),
					{ type: "compassResource", compassResource: rid },
				]),
		),
	});
};

const granularUsage = async (rest: string, request: { period?: string; datasets?: string[]; dimensions?: string[]; limit?: number }) => {
	const match = rest.match(/^\/usage\/granular\/(dataset|project|top\/project|top\/uncaptured\/project)\/([^/]+)$/);
	if (!match) return undefined;
	const [, scope, encodedRid] = match;
	const rid = decodeURIComponent(encodedRid);
	const batch = scope === "dataset" && rid === "batch";
	if (!request || (batch && (!Array.isArray(request.datasets) || request.datasets.length > 200 || !request.datasets.every(id => typeof id === "string")))) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
	if (!batch && byRid(rid)?.type !== (scope === "dataset" ? "dataset" : "compass-project")) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
	const period = request.period ?? "DAILY";
	if (!["DAILY", "WEEKLY", "MONTHLY"].includes(period) || (request.dimensions !== undefined && !Array.isArray(request.dimensions))) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
	const datasetRids = batch ? new Set(request.datasets) : new Set(scope === "dataset" ? [rid] : resources.filter(resource => resource.type === "dataset" && projectOf(resource) === rid).map(resource => resource.rid));
	const today = dayOf(new Date().toISOString());
	const days = period === "MONTHLY" ? 365 : period === "WEEKLY" ? 90 : 30;
	const start = today - (days - 1) * dayMs;
	const dimension = (name: string) => !request.dimensions?.length || request.dimensions.includes(name);
	const blank = () => ({ batchCompute: { data: {} as Record<string, number> }, catalogStorage: { data: {} as Record<string, number> } });
	const project = blank();
	const perDataset = new Map<string, ReturnType<typeof blank>>();
	const add = (usage: ReturnType<typeof blank>, metric: keyof ReturnType<typeof blank>, day: number, value: number) => {
		const date = bucketKey(day, period);
		usage[metric].data[date] = (usage[metric].data[date] ?? 0) + value;
	};
	const record = (datasetRid: string, metric: keyof ReturnType<typeof blank>, day: number, value: number) => {
		const usage = perDataset.get(datasetRid);
		if (!usage || day < start || day > today) return;
		add(usage, metric, day, value);
		add(project, metric, day, value);
	};
	for (const id of datasetRids) {
		if (byRid(id)?.type !== "dataset") continue;
		if (!(await authorize(id)).allowed) continue;
		perDataset.set(id, blank());
	}
	const uncaptured = scope === "top/uncaptured/project";
	if (dimension("BATCH_COMPUTE")) {
		const runs = measuredRuns();
		const captured = new Set(runs.map(run => run.transactionRid));
		if (!uncaptured) for (const run of runs) {
			record(run.datasetRid, "batchCompute", dayOf(run.finishedAt), durationSeconds(run.startedAt, run.finishedAt));
		}
		for (const txn of transactions) {
			if (txn.status !== "COMMITTED" || !txn.closedAt || captured.has(txn.rid)) continue;
			record(txn.datasetRid, "batchCompute", dayOf(txn.closedAt), Math.max(0, (Date.parse(txn.closedAt) - Date.parse(txn.startedAt)) / 1000));
		}
	}
	if (!uncaptured && dimension("CATALOG_STORAGE")) {
		const bytes = new Map<string, number>();
		for (const file of files) if (perDataset.has(file.datasetRid)) bytes.set(file.datasetRid, (bytes.get(file.datasetRid) ?? 0) + file.sizeBytes);
		for (const [datasetRid, value] of bytes) record(datasetRid, "catalogStorage", today, value);
	}
	const view = (usage: ReturnType<typeof blank>) => ({ ...(dimension("BATCH_COMPUTE") ? { batchCompute: usage.batchCompute } : {}), ...(dimension("CATALOG_STORAGE") ? { catalogStorage: usage.catalogStorage } : {}) });
	if (batch) return json({ data: Object.fromEntries([...perDataset].map(([id, usage]) => [id, view(usage)])) });
	if (scope === "dataset") return json(view(perDataset.get(rid) ?? blank()));
	if (scope === "project") return json(view(project));
	const limit = request.limit ?? 20;
	if (!Number.isInteger(limit) || limit < 1 || limit > 200) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
	const metric = !uncaptured && !dimension("BATCH_COMPUTE") ? "catalogStorage" : "batchCompute";
	const datasets = [...perDataset].map(([datasetRid, usage]) => ({ datasetRid, usage: view(usage), total: Object.values(usage[metric].data).reduce((sum, value) => sum + value, 0) })).filter(item => item.total > 0).sort((a, b) => b.total - a.total || a.datasetRid.localeCompare(b.datasetRid)).slice(0, limit);
	return json({ datasets });
};

export const usageAccountRid =
	"ri.resource-policy-manager..usage-account.fossantir-default";

const invoicedDimensions = [
	"FOUNDRY_COMPUTE",
	"FOUNDRY_ONTOLOGY",
	"FOUNDRY_STORAGE",
];

const availableCategoriesV2 = Object.entries(usageCategoryNames).map(
	([id, defaultDisplayName]) => ({
		id,
		categoryId: id,
		defaultDisplayName,
		syntheticCategories: [],
	}),
);

const usageModel = (dimensions = invoicedDimensions) => ({
	invoicedDimensions: dimensions,
	availableCategoriesV2,
	usageCategoriesV2: availableCategoriesV2,
	categories: {},
	syntheticCategories: {},
	usageAccounts: [usageAccountRid],
});

type BillingMetadata = {
	invoiceConfiguration: { currency: string; unitPrices?: Partial<typeof localUnitPrices> };
	invoiceConfig: { currencyConfig: { type: string; ubp: { currency: string } } };
	invoicedDimensions: string[];
	startInclusive: string;
	endExclusive: string;
	lastUpdated: string;
};

const billingMetadata = async (rid: string, project = false): Promise<BillingMetadata> => {
	const namespace = "usage-aggregator:billing-metadata";
	const key = project ? `project:${rid}` : rid;
	const stored = await kvGet<BillingMetadata>(namespace, key);
	if (stored) return stored;
	const inherited = project ? await billingMetadata(billingEntityRid) : undefined;
	const timestamps = resources.map((resource) => resource.updatedAt).filter(Boolean).sort();
	const currency = inherited?.invoiceConfiguration.currency ?? "USD";
	const defaults: BillingMetadata = inherited ?? {
		invoiceConfiguration: { currency },
		invoiceConfig: { currencyConfig: { type: "ubp", ubp: { currency } } },
		invoicedDimensions,
		startInclusive: resources.map((resource) => resource.createdAt).filter(Boolean).sort()[0] ?? "2020-01-01T00:00:00.000Z",
		endExclusive: "2099-01-01T00:00:00.000Z",
		lastUpdated: timestamps.at(-1) ?? "2020-01-01T00:00:00.000Z",
	};
	await kvSet(namespace, key, defaults);
	return defaults;
};

type ProjectUsageInput = { usageAccountRid?: string; projectRids?: string[]; period?: string; startInclusive?: string; endInclusive?: string };

const validProjectUsageInput = (input: ProjectUsageInput) => {
	if (!input || typeof input !== "object" || Array.isArray(input)) return false;
	if (input.projectRids !== undefined && (!Array.isArray(input.projectRids) || input.projectRids.some((rid) => typeof rid !== "string"))) return false;
	if (input.usageAccountRid !== undefined && typeof input.usageAccountRid !== "string") return false;
	if (input.period !== undefined && !["DAILY", "WEEKLY", "MONTHLY"].includes(input.period)) return false;
	const start = input.startInclusive === undefined ? Number.NEGATIVE_INFINITY : Date.parse(input.startInclusive);
	const end = input.endInclusive === undefined ? Number.POSITIVE_INFINITY : Date.parse(input.endInclusive);
	return !Number.isNaN(start) && !Number.isNaN(end) && start <= end;
};

const projectBuckets = async (scope: string, input: ProjectUsageInput) => {
	const accountRidForProject = scope === "usage-account-projects"
		? (await import("./resource-policy-manager")).accountRidForProject
		: undefined;
	const projects = new Map<string, { data: Record<string, number>; total: number }>();
	for (const project of resources) {
		if (project.type !== "compass-project" || (input.projectRids && !input.projectRids.includes(project.rid))) continue;
		if (accountRidForProject && accountRidForProject(project.rid) !== (input.usageAccountRid ?? usageAccountRid)) continue;
		if (!(await authorize(project.rid)).allowed) continue;
		projects.set(project.rid, { data: {}, total: 0 });
	}
	return projects;
};

const projectStorage = async (scope: string, indexed: boolean, input: ProjectUsageInput) => {
	const projects = await projectBuckets(scope, input);
	const index = new Set(objectTypeDefs.map((object) => object.datasetRid));
	const dates = new Map(transactions.filter((txn) => txn.status === "COMMITTED").map((txn) => [txn.rid, txn.closedAt ?? txn.startedAt]));
	const datasets = new Map<string, ReturnType<typeof projects.get>>();
	for (const resource of resources) {
		if (resource.type !== "dataset" || (indexed && !index.has(resource.rid))) continue;
		const project = projectOf(resource);
		const result = project ? projects.get(project) : undefined;
		if (result && (await authorize(resource.rid)).allowed) datasets.set(resource.rid, result);
	}
	const start = input.startInclusive ? Date.parse(input.startInclusive) : Number.NEGATIVE_INFINITY;
	const end = input.endInclusive ? Date.parse(input.endInclusive) : Number.POSITIVE_INFINITY;
	for (const file of files) {
		const result = datasets.get(file.datasetRid);
		const date = dates.get(file.transactionRid);
		if (!result || !date) continue;
		const time = Date.parse(date);
		if (time < start || time > end) continue;
		const bucket = bucketKey(dayOf(date), input.period);
		result.data[bucket] = (result.data[bucket] ?? 0) + file.sizeBytes;
		result.total += file.sizeBytes;
	}
	return { usageByProject: Object.fromEntries(projects) };
};

const projectWorkspaceUsage = async (scope: string, reserved: boolean, input: ProjectUsageInput) => {
	const projects = await projectBuckets(scope, input);
	const { containers, deployments } = await import("./code-workspaces");
	const start = input.startInclusive ? Date.parse(input.startInclusive) : Number.NEGATIVE_INFINITY;
	const now = Date.now();
	const end = input.endInclusive ? Math.min(now, Date.parse(input.endInclusive) + 1) : now;
	const byContainer = new Map(containers.map(container => [container.rid, container]));
	const cpus = new Map<string, number>();
	for (const deployment of deployments) {
		const container = byContainer.get(deployment.containerRid);
		if (!container?.projectRid) continue;
		const project = projects.get(container.projectRid);
		if (!project || !(await authorize(container.rid)).allowed) continue;
		const from = Math.max(start, Date.parse(deployment.createdAt));
		const to = deployment.status === "RUNNING" ? end : Math.min(end, Date.parse(deployment.pausedAt ?? ""));
		if (!(from < to)) continue;
		if (reserved && !cpus.has(container.projectRid)) {
			const profile = await kvGet<{cpu: number}>("code-workspaces", `profile:${container.projectRid}`);
			cpus.set(container.projectRid, profile?.cpu ?? 1);
		}
		for (let time = from; time < to;) {
			const day = Math.floor(time / dayMs) * dayMs;
			const next = Math.min(to, day + dayMs);
			const bucket = bucketKey(day, input.period);
			const seconds = (next - time) / 1000 * (cpus.get(container.projectRid) ?? 1);
			project.data[bucket] = (project.data[bucket] ?? 0) + seconds;
			project.total += seconds;
			time = next;
		}
	}
	return {usageByProject: Object.fromEntries(projects)};
};

const projectFeatureFlags = new Map<string, boolean>([["IS_INTERNAL_TABLES_ENABLED", false]]);

const svc: Service = {
	name: "usage-aggregator",
	prefix,
	handle: async ({ path, method, body }) => {
		if (method !== "GET" && method !== "POST") return undefined;
		const rest = path.slice(prefix.length);
		if (method === "POST" && rest.startsWith("/usage/granular/")) return granularUsage(rest, await body());

		if (method === "GET" && rest === "/usage/projects/feature-flags") {
			const stored = await kvGet<Record<string, boolean>>("usage", "project-feature-flags");
			if (!stored) await kvSet("usage", "project-feature-flags", Object.fromEntries(projectFeatureFlags));
			return json(stored ?? Object.fromEntries(projectFeatureFlags));
		}

		const workspace = /^\/usage\/projects\/(all-projects|all-visible-projects|usage-account-projects)(\/interactive-compute)?$/.exec(rest);
		if (method === "POST" && workspace) {
			const input = await body();
			if (!validProjectUsageInput(input)) return invalidTableRequest();
			return json(await projectWorkspaceUsage(workspace[1], !workspace[2], input));
		}

		const storage = /^\/usage\/projects\/(all-projects|all-visible-projects|usage-account-projects)\/(disk|indexed-storage)$/.exec(rest);
		if (method === "POST" && storage) {
			const input = await body();
			if (!validProjectUsageInput(input)) return invalidTableRequest();
			return json(await projectStorage(storage[1], storage[2] === "indexed-storage", input));
		}

		const table = rest.match(
			/^\/usage\/table\/model\/(project\/)?([^/]+)(\/.*)?$/,
		);
		if (table) {
			const scope = decodeURIComponent(table[2]);
			const projectScope = table[1] ? scope : undefined;
			const sub = table[3] ?? "";
			if (!sub && method === "GET") {
				const metadata = await billingMetadata(scope, !!projectScope);
				return json(usageModel(metadata.invoicedDimensions));
			}
			if (method !== "POST") return;
			if (sub === "/top-resources") return topResources((await body()) ?? {}, projectScope);
			const query = /^\/(usage|currency)\/(summary|granular|top-rows)(?:\/([^/]+))?$/.exec(sub);
			const legacy = query ? null : /^\/(usage|currency)\/([^/]+)(\/top)?$/.exec(sub);
			if (!query && !legacy) return;
			if (query?.[3] && query[2] !== "granular") return;
			const dimension = query?.[3] ?? legacy?.[2];
			if (dimension && !invoicedDimensions.includes(decodeURIComponent(dimension))) return invalidTableRequest();
			const currency = (query?.[1] ?? legacy?.[1]) === "currency";
			const input = (await body()) ?? {};
			return usageTable(input as SummaryRequest, {
				projectScope,
				dimension: dimension ? decodeURIComponent(dimension) : undefined,
				granular: query?.[2] === "granular",
				ranked: query?.[2] === "top-rows" || !!legacy?.[3],
				unitPrices: currency ? (await billingMetadata(scope, !!projectScope)).invoiceConfiguration.unitPrices ?? {} : undefined,
			});
		}

		const metadataPath = /^\/usage\/table\/metadata\/([^/]+)$/.exec(rest);
		if (metadataPath && method === "GET") {
			const metadata = await billingMetadata(decodeURIComponent(metadataPath[1]));
			return json({ invoicedDimensions: metadata.invoicedDimensions, lastUpdated: metadata.lastUpdated });
		}

		const billingPath = /^\/billing-metadata\/(enrollment|project)\/(all\/|lastUpdated\/)?([^/]+)(?:\/era\/(currency|invoiced-dimension)(\/v2)?)?$/.exec(rest);
		if (billingPath && method === "GET") {
			const rid = decodeURIComponent(billingPath[3]);
			const metadata = await billingMetadata(rid, billingPath[1] === "project");
			if (billingPath[4] === "invoiced-dimension" && billingPath[5]) return json([{
				startDateInclusive: metadata.startInclusive.slice(0, 10),
				endDateInclusive: new Date(Date.parse(metadata.endExclusive) - 1).toISOString().slice(0, 10),
				invoicedDimensions: metadata.invoicedDimensions.map((invoicedDimensionId) => ({ invoicedDimensionId, unit: unitOf(invoicedDimensionId) })),
			}]);
			if (billingPath[4]) return json({ eras: [{
				startInclusive: metadata.startInclusive,
				endExclusive: metadata.endExclusive,
				value: billingPath[4] === "currency" ? metadata.invoiceConfiguration.currency : metadata.invoicedDimensions,
			}] });
			if (billingPath[2] === "lastUpdated/") return json(metadata.lastUpdated);
			if (billingPath[2] === "all/") return json([{ enrollmentRid: rid, invoiceConfiguration: metadata.invoiceConfiguration }]);
			return json({ invoiceConfiguration: metadata.invoiceConfiguration, invoiceConfig: metadata.invoiceConfig });
		}

		if (rest === "/metrics") return json(await metricsResponse());

		const project = projectUsagePath.exec(rest);
		if (project)
			return json(await projectUsageResponse(decodeURIComponent(project[1])));

		return undefined;
	},
};

const billingEntityRid =
	"ri.resource-policy-manager..resource-management-enrollment.fossantir";

const gid = (type: string, key: string) =>
	Buffer.from(`fossantir:${type}:${key}`).toString("base64");

const unitOf = (invoicedDimensionId: string) => invoicedDimensionId === "FOUNDRY_COMPUTE" ? "COMPUTE_SECONDS" : "GB_MONTHS";

const invoicedDimensionEra = () => ({
	__typename: "UsageInvoicedDimensionEra",
	startDateInclusive: "2020-01-01T00:00:00.000Z",
	endDateInclusive: `${new Date().getUTCFullYear() + 1}-12-31T23:59:59.999Z`,
	invoicedDimensions: invoicedDimensions.map((invoicedDimensionId) => ({
		__typename: "InvoicedDimensionWithUnit",
		invoicedDimensionId,
		unit: unitOf(invoicedDimensionId),
	})),
});

const billingEntity = () => ({
	__typename: "BillingEntity",
	_id: gid("BillingEntity", billingEntityRid),
	rid: billingEntityRid,
	name: org.name,
	enrollment: {
		__typename: "Enrollment",
		_id: gid("ControlPanelEnrollment", enrollmentRid),
		rid: enrollmentRid,
	},
	activeInvoiceConfiguration: {
		__typename: "UsageInvoiceConfiguration",
		currency: "USD",
	},
	erasConfiguration: {
		__typename: "ErasConfiguration",
		invoicedDimensionEras: [invoicedDimensionEra()],
		currencyEras: [
			{
				__typename: "CurrencyEra",
				startInclusive: "2020-01-01T00:00:00.000Z",
				endExclusive: "2099-01-01T00:00:00.000Z",
				currency: "USD",
			},
		],
	},
	permissions: {
		__typename: "BillingEntityPermissions",
		_id: gid("BillingEntityPermissions", billingEntityRid),
		canViewInvoices: true,
	},
	usageDataAvailableUntil: `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`,
	wasBillingMetadataEverSet: true,
	resourceQueues: [],
	resourceQueueLimits: { maxPermits: 64, maxVcpus: 64, maxVgpus: 0 },
	isContinuousComputeEnabled: false,
	usageAccounts: [
		{
			__typename: "UsageAccount",
			_id: gid("UsageAccount", usageAccountRid),
			rid: usageAccountRid,
			name: "Default",
			description: "All projects in the fossantir enrollment",
			isInternal: false,
			permissions: {
				__typename: "Permissions",
				canEdit: true,
				canEditAssignments: true,
			},
			defaultForNamespaces: [
				{
					__typename: "Namespace",
					_id: gid("Namespace", "ri.compass.main.folder.0"),
					rid: "ri.compass.main.folder.0",
				},
			],
		},
	],
});

export const usageResolvers: Record<
	string,
	(args: Record<string, unknown>) => unknown
> = {
	billingEntities: () => [billingEntity()],
	billingEntity: (args) =>
		args.rid === billingEntityRid || args.rid == null ? billingEntity() : null,
	usagePricingModel: () => ({
		__typename: "UsagePricingModel",
		usageCategoriesV2: Object.entries(usageCategoryNames).map(([id, name]) => ({
			__typename: "UsageCategory",
			categoryId: id,
			name,
			description: name,
		})),
	}),
};

export default svc;

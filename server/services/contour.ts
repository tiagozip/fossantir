import { kvGet, kvSet, kvWriter } from "../db";
import { assertAccess, authorize, READ, requireWrite, WRITE } from "../lib/access";
import { reports } from "./report";
import { conjureErrorResponse, resourceNotFound } from "../lib/conjure";
import { resolveBranch } from "../lib/contour-data";
import {
	bump,
	chainTo,
	cloneRef,
	cloneRefs,
	dependenciesOf,
	exportRefs,
	getRef,
	type Ref,
	refView,
	restoreRefs,
} from "../lib/contour-paths";
import {
	parameterKey,
	requiredParameters,
	requiredParametersByNode,
} from "../lib/contour-params";
import { evaluateNodeData, handlePaths } from "../lib/contour-routes";
import {
	branches,
	type Field,
	files,
	me,
	notifyTransactionCommit,
	now,
	resources,
	scheduleFlush,
	schemas,
	transactions,
	txnsOf,
} from "../lib/store";
import { policyOf } from "../lib/rlp-eval";
import { activeFiles } from "../query/executor";
import { json, type Service } from "../router";
import compass from "./compass";
import { safeRegexTest } from "../lib/safe-regex";
import { compassExtras } from "./compass-extras";
import { parseCsv } from "./foundry-sql-server";
import { handleDatasetPreviewSyncOrAsync } from "./dataset-preview";

const prefix = "/contour/api";

type Dashboard = {
	boardCells: Record<string, unknown>;
	textCells: Record<string, unknown>;
	title: { type: "v0"; v0: { value: string } };
	layout: { rows: unknown[] };
	version: number;
	versionedLayout: {
		type: "v1";
		v1: { tabOrder: string[]; tabs: Record<string, unknown> };
	};
};

type Analysis = {
	id: { rid: string };
	name: string;
	refs: unknown[];
	parameters: Array<Record<string, unknown>>;
	parameterGroups: unknown[];
	ungroupedParametersOrdering: string[];
	respectParameterGroupOrdering: boolean;
	creatorUserId: string;
	createdAt: string;
	updatedAt: string;
	shouldUseCreatorForPermissions: boolean;
	shouldAnalysisUpdateOnOpen: boolean;
	shouldAnalysisAutopropagate: boolean;
	defaultAnalysisView: "PATHS" | "DASHBOARD" | "DASHBOARD_VIEWERS_ONLY";
	defaultAnalysisViewMode: string;
	forceDashboardForViewers: boolean;
	displayTimezone: string | null;
	shouldUseBrowserTimezone: boolean;
	tags: string[];
	markings: string[];
	contextRid?: string;
	autosaved?: boolean;
};

type PathSegment = {
	rid: { rid: string };
	nodes: Array<{
		id: { id: string };
		boardType: string;
		state: Record<string, unknown>;
	}>;
};

type MacroRecord = {
	rid: { rid: string };
	segmentRid: { rid: string };
	name: string;
	displayName: string;
	description: string;
	version: number;
	permissions: {
		shareMode: string;
		organizationRids: string[];
	};
	metadata: {
		authoring: { creator: { id: string } };
		provenance: Record<string, unknown>;
	};
	provenance: Record<string, unknown>;
	logic: { segmentRid: { rid: string } };
};

type SavedDatasetInfo = {
	datasetId: { rid: string };
	branch: string;
	refId: { rid: string };
	nodeId: { id: string };
	parametersByBranch: Record<string, unknown>;
};

type ExportJob = {
	jobId: string;
	refRid: string;
	nodeId: string;
	exportType: string;
	status: "SUCCESS" | "IN_PROGRESS" | "ERROR";
	content: string;
	createdAt: string;
};

const analyses = new Map<string, Analysis>();
const dashboards = new Map<string, Dashboard>();
const macros = new Map<string, MacroRecord>();
const segments = new Map<string, PathSegment>();
const savedDatasets = new Map<string, SavedDatasetInfo>();
const exportJobs = new Map<string, ExportJob>();

export const savedDatasetOn = (datasetRid: string, branch: string) =>
	[...savedDatasets.values()].find((info) => info.datasetId.rid === datasetRid && info.branch === branch);

const dashboardExports = new Map<string, Record<string, unknown>>();
const projectScopedAnalyses = new Set<string>();
const projectScopedRefs = new Set<string>();
const locks = new Map<
	string,
	{
		owner: string;
		sessionId: string;
		subscribedUntil: number;
		expiresAt: number;
	}
>();

type SavedState = {
	analyses: Analysis[];
	dashboards: Array<[string, Dashboard]>;
	refs: Parameters<typeof restoreRefs>[0];
	sourceUpdates?: Array<[string, string]>;
	macros?: MacroRecord[];
	segments?: PathSegment[];
	savedDatasets?: Array<[string, SavedDatasetInfo]>;
	exportJobs?: ExportJob[];
	dashboardExports?: Array<[string, Record<string, unknown>]>;
	projectScopedAnalyses?: string[];
	projectScopedRefs?: string[];
};

const sourceUpdates = new Map<string, string>();

const save = kvWriter("contour", "state", () => ({
	analyses: [...analyses.values()],
	dashboards: [...dashboards],
	refs: exportRefs(),
	sourceUpdates: [...sourceUpdates],
	macros: [...macros.values()],
	segments: [...segments.values()],
	savedDatasets: [...savedDatasets],
	exportJobs: [...exportJobs.values()],
	dashboardExports: [...dashboardExports],
	projectScopedAnalyses: [...projectScopedAnalyses],
	projectScopedRefs: [...projectScopedRefs],
}));

const saved = await kvGet<SavedState>("contour", "state");
for (const analysis of saved?.analyses ?? [])
	analyses.set(analysis.id.rid, analysis);
for (const [rid, dashboard] of saved?.dashboards ?? [])
	dashboards.set(rid, dashboard);
restoreRefs(saved?.refs ?? []);
for (const [key, value] of saved?.sourceUpdates ?? [])
	sourceUpdates.set(key, value);
for (const macro of saved?.macros ?? [])
	macros.set(macro.rid.rid, macro);
for (const segment of saved?.segments ?? [])
	segments.set(segment.rid.rid, segment);
for (const [refRid, info] of saved?.savedDatasets ?? [])
	savedDatasets.set(refRid, info);
for (const job of saved?.exportJobs ?? [])
	exportJobs.set(job.jobId, job);
for (const [key, config] of saved?.dashboardExports ?? [])
	dashboardExports.set(key, config);
for (const rid of saved?.projectScopedAnalyses ?? [])
	projectScopedAnalyses.add(rid);
for (const rid of saved?.projectScopedRefs ?? [])
	projectScopedRefs.add(rid);

const emptyDashboard = (): Dashboard => ({
	boardCells: {},
	textCells: {},
	title: { type: "v0", v0: { value: "" } },
	layout: { rows: [] },
	version: 0,
	versionedLayout: { type: "v1", v1: { tabOrder: [], tabs: {} } },
});

const enabledBoards = [
	"chart",
	"column-editor",
	"combine-columns",
	"convert-types",
	"curated-join",
	"distribution",
	"duplicate-columns",
	"expression",
	"filter",
	"find-and-replace",
	"grid",
	"group-by",
	"heatmap",
	"histogram",
	"join-columns",
	"join-rows",
	"link",
	"markdown",
	"parse-date",
	"pivot-table",
	"regression",
	"remove-columns",
	"rename-column",
	"reorder-columns",
	"set-math",
	"sort-columns",
	"split-column",
	"starting",
	"summary",
	"table",
	"timeseries",
	"rank-filter",
	"unpivot",
];

const expressionFunctions = [
	"abs",
	"acos",
	"add_months",
	"array_agg",
	"array_agg_distinct",
	"array_contains",
	"array_join",
	"ascii",
	"asin",
	"atan",
	"atan2",
	"avg",
	"base64",
	"cbrt",
	"ceil",
	"coalesce",
	"concat",
	"concat_ws",
	"corr",
	"cos",
	"cosh",
	"count",
	"count_distinct",
	"covar_pop",
	"covar_samp",
	"cume_dist",
	"current_date",
	"current_timestamp",
	"current_unix_timestamp",
	"date_add",
	"date_diff",
	"date_format",
	"date_sub",
	"date_trunc",
	"day_of_month",
	"day_of_week",
	"day_of_year",
	"degrees",
	"dense_rank",
	"e",
	"exp",
	"expm1",
	"explode",
	"factorial",
	"first",
	"floor",
	"format_number",
	"format_string",
	"from_unixtime",
	"from_utc_timestamp",
	"greatest",
	"hex",
	"hour",
	"hypot",
	"initcap",
	"instr",
	"isnan",
	"isnotnull",
	"isnull",
	"kurtosis",
	"lag",
	"last",
	"last_day",
	"lead",
	"least",
	"length",
	"levenshtein",
	"ln",
	"locate",
	"log",
	"log10",
	"log1p",
	"log2",
	"lower",
	"lpad",
	"ltrim",
	"max",
	"md5",
	"median",
	"min",
	"minute",
	"mod",
	"monotonically_increasing_id",
	"month",
	"months_between",
	"next_day",
	"ntile",
	"nullif",
	"percent_rank",
	"percentile_approx",
	"pi",
	"pmod",
	"pow",
	"quarter",
	"radians",
	"rand",
	"randn",
	"rank",
	"regexp_extract",
	"regexp_replace",
	"repeat",
	"replace",
	"reverse",
	"rint",
	"round",
	"row_number",
	"rpad",
	"rtrim",
	"second",
	"sha1",
	"sha2",
	"shiftleft",
	"shiftright",
	"shiftrightunsigned",
	"signum",
	"sin",
	"sinh",
	"size",
	"skewness",
	"sort_array",
	"soundex",
	"split",
	"sqrt",
	"stddev",
	"stddev_pop",
	"stddev_samp",
	"struct",
	"substring",
	"substring_index",
	"sum",
	"sum_distinct",
	"tan",
	"tanh",
	"to_date",
	"to_json",
	"to_utc_timestamp",
	"translate",
	"trim",
	"trunc",
	"unbase64",
	"unhex",
	"unix_timestamp",
	"upper",
	"var_pop",
	"var_samp",
	"variance",
	"week_of_year",
	"year",
];

const unaryFunctions = new Set([
	"abs","acos","asin","atan","base64","cbrt","ceil","cos","cosh","degrees","exp","expm1","factorial","floor","hex","hour","initcap","isnan","isnotnull","isnull","length","ln","log10","log1p","log2","lower","ltrim","md5","minute","month","quarter","radians","reverse","rint","round","rtrim","second","sha1","signum","sin","sinh","size","soundex","sqrt","tan","tanh","trim","unbase64","unhex","upper","year",
]);
const stringFunctions = new Set([
	"ascii","base64","concat","concat_ws","date_format","format_number","format_string","hex","initcap","lower","lpad","ltrim","md5","regexp_extract","regexp_replace","repeat","replace","reverse","rpad","rtrim","sha1","sha2","soundex","substring","substring_index","to_json","translate","trim","unbase64","unhex","upper",
]);
const dateFunctions = new Set([
	"add_months","current_date","date_add","date_sub","date_trunc","last_day","next_day","to_date","trunc",
]);
const timestampFunctions = new Set([
	"current_timestamp","from_unixtime","from_utc_timestamp","to_utc_timestamp",
]);
const longFunctions = new Set([
	"count","count_distinct","current_unix_timestamp","date_diff","day_of_month","day_of_week","day_of_year","dense_rank","hour","instr","length","levenshtein","locate","minute","monotonically_increasing_id","month","ntile","quarter","rank","row_number","second","size","unix_timestamp","week_of_year","year",
]);
const booleanFunctions = new Set(["array_contains","isnan","isnotnull","isnull"]);

const expressionFunctionReturnType = (name: string) => {
	if (stringFunctions.has(name)) return "STRING";
	if (dateFunctions.has(name)) return "DATE";
	if (timestampFunctions.has(name)) return "TIMESTAMP";
	if (booleanFunctions.has(name)) return "BOOLEAN";
	if (longFunctions.has(name)) return "LONG";
	return "DOUBLE";
};

const expressionFunctionList = expressionFunctions.map((name) => ({
	name,
	numArgs: unaryFunctions.has(name) ? 1 : -1,
	returnType: expressionFunctionReturnType(name),
	documentation: `${name}(...)`,
}));

const noContent = () => new Response(null, { status: 204 });

const splitIdentifier = (identifier: string) => {
	const at = identifier.lastIndexOf(":");
	return at < 0 ? identifier : identifier.slice(0, at);
};

const sourceDatasetOf = (description: unknown) => {
	const value = description as { identifier?: unknown } | undefined;
	return typeof value?.identifier === "string"
		? splitIdentifier(value.identifier)
		: undefined;
};

const sourceSignatureOf = (datasetRid: string | undefined) => {
	if (!datasetRid) return undefined;
	const committed = txnsOf(datasetRid).filter(
		(txn) => txn.status === "COMMITTED",
	);
	return committed
		.map((txn) => `${txn.rid}:${txn.closedAt ?? txn.startedAt}`)
		.join("|");
};

const updateKey = (refRid: string, nodeId: string) => `${refRid}\n${nodeId}`;

const nodeUpdateStatus = (refRid: string, nodeId: string) => {
	const ref = getRef(refRid);
	const node = ref?.nodes.find((item) => item.id === nodeId);
	if (!ref || !node) return undefined;
	const first = chainTo(ref, nodeId)[0];
	const startingSetDescription = first?.boardState.startingSetDescription;
	const datasetRid = sourceDatasetOf(startingSetDescription);
	const signature = sourceSignatureOf(datasetRid);
	if (!signature) return { isUpdateable: false };
	const key = updateKey(refRid, nodeId);
	const previous = sourceUpdates.get(key);
	if (previous === undefined) {
		sourceUpdates.set(key, signature);
		return { isUpdateable: false };
	}
	if (previous === signature) return { isUpdateable: false };
	return {
		isReady: true,
		isUpdateable: true,
		updateableSetDescriptions: [startingSetDescription],
	};
};

const markUpdated = (refRid: string, nodeId?: string) => {
	const ref = getRef(refRid);
	if (!ref) return false;
	const nodes = nodeId
		? ref.nodes.filter((node) => node.id === nodeId)
		: ref.nodes;
	for (const node of nodes) {
		const first = chainTo(ref, node.id)[0];
		const signature = sourceSignatureOf(
			sourceDatasetOf(first?.boardState.startingSetDescription),
		);
		if (signature) sourceUpdates.set(updateKey(refRid, node.id), signature);
	}
	return nodeId ? nodes.length > 0 : true;
};

const create = (
	name: string,
	parent: string | null,
	rid: string | null,
	markings: string[],
) => {
	const id = rid ?? `ri.contour.main.analysis.${crypto.randomUUID()}`;
	const stamp = now();
	const analysis: Analysis = {
		id: { rid: id },
		name,
		refs: [],
		parameters: [],
		parameterGroups: [],
		ungroupedParametersOrdering: [],
		respectParameterGroupOrdering: false,
		creatorUserId: me.id,
		createdAt: stamp,
		updatedAt: stamp,
		shouldUseCreatorForPermissions: false,
		shouldAnalysisUpdateOnOpen: false,
		shouldAnalysisAutopropagate: true,
		defaultAnalysisView: "PATHS",
		defaultAnalysisViewMode: "VIEW",
		forceDashboardForViewers: false,
		displayTimezone: null,
		shouldUseBrowserTimezone: true,
		tags: [],
		markings,
	};
	analyses.set(id, analysis);
	dashboards.set(id, emptyDashboard());
	if (parent && !resources.some((x) => x.rid === id)) {
		resources.push({
			rid: id,
			name,
			type: "contour-analysis" as never,
			parent,
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
			markings,
		});
		scheduleFlush();
	}
	return analysis;
};

const ridOf = (val: unknown): string =>
	typeof val === "string"
		? val
		: typeof (val as { rid?: unknown })?.rid === "string"
			? ((val as { rid: string }).rid)
			: "";

const idOf = (val: unknown): string =>
	typeof val === "string"
		? val
		: typeof (val as { id?: unknown })?.id === "string"
			? ((val as { id: string }).id)
			: "";

const buildSegment = (req: Record<string, any>): PathSegment => {
	const segmentRid = `ri.contour.main.segment.${crypto.randomUUID()}`;
	const ephemeral =
		req?.ephemeralBoardStatesByNodeId &&
		typeof req.ephemeralBoardStatesByNodeId === "object"
			? (req.ephemeralBoardStatesByNodeId as Record<string, Record<string, unknown>>)
			: {};
	const refRid = ridOf(req?.refId ?? req?.refRid ?? req?.pathRef);
	const startId = idOf(req?.startId);
	const endId = idOf(req?.endId) || startId;
	const ref = refRid ? getRef(refRid) : undefined;
	const nodes: PathSegment["nodes"] = [];
	if (Array.isArray(req?.nodes) && req.nodes.length > 0) {
		for (const raw of req.nodes) {
			const nodeId = idOf(raw?.id) || crypto.randomUUID();
			const state =
				raw?.state && typeof raw.state === "object" ? raw.state : {};
			const boardType =
				typeof raw?.boardType === "string"
					? raw.boardType
					: state["@type"] === "ExpressionBoardStateV4"
						? "expression"
						: "filter";
			nodes.push({ id: { id: nodeId }, boardType, state });
		}
	} else if (ref) {
		const chain = chainTo(ref, endId || ref.head.id);
		const startIdx = startId
			? Math.max(
					0,
					chain.findIndex((n) => n.id === startId),
				)
			: 0;
		const slice = chain.slice(startIdx);
		for (const item of slice) {
			if (item.boardType === "starting" && !ephemeral[item.id]) continue;
			const state = ephemeral[item.id] ?? item.boardState;
			const boardType =
				state?.["@type"] === "ExpressionBoardStateV4"
					? "expression"
					: item.boardType;
			nodes.push({ id: { id: item.id }, boardType, state });
		}
	}
	for (const [nodeId, state] of Object.entries(ephemeral)) {
		if (nodes.some((n) => n.id.id === nodeId)) continue;
		const boardType =
			state?.["@type"] === "ExpressionBoardStateV4"
				? "expression"
				: typeof req?.boardType === "string"
					? req.boardType
					: "expression";
		nodes.push({ id: { id: nodeId }, boardType, state });
	}
	if (nodes.length === 0 && typeof req?.expression === "string") {
		const nodeId = startId || crypto.randomUUID();
		nodes.push({
			id: { id: nodeId },
			boardType: "expression",
			state: {
				"@type": "ExpressionBoardStateV4",
				action: req.action ?? "AGGREGATE",
				expressions: [
					{
						columnName: req.columnName ?? req.macroName ?? req.name ?? "metric",
						expression: req.expression,
					},
				],
				groupByExpressions: [],
				localParametersInfo: Array.isArray(req.localParametersInfo)
					? req.localParametersInfo
					: [],
				localParametersMap: { parameters: {} },
			},
		});
	}
	const segment: PathSegment = { rid: { rid: segmentRid }, nodes };
	segments.set(segmentRid, segment);
	return segment;
};

const buildProvenance = (req: Record<string, any>) => {
	const analysisRid = ridOf(req?.analysisRid);
	const refRid = ridOf(req?.refId ?? req?.refRid ?? req?.pathRef);
	const startId = idOf(req?.startId);
	const endId = idOf(req?.endId) || startId;
	return {
		analysisRid: { rid: analysisRid },
		endId: { id: endId },
		ephemeralBoardStatesByNodeId: req?.ephemeralBoardStatesByNodeId ?? {},
		inputParametersByBoard: req?.inputParametersByBoard ?? {},
		parameterMap: req?.parameterMap ?? { parameters: {} },
		refId: { rid: refRid },
		refRid: { rid: refRid },
		startId: { id: startId },
		originalPathHead: { id: endId },
	};
};

const matchesMacroFilter = (
	macro: MacroRecord,
	segment: PathSegment | undefined,
	filter: any,
): boolean => {
	if (!filter || typeof filter !== "object") return true;
	const kind = filter["filter-type"] ?? filter.type;
	if (!kind) return true;
	if (kind === "and")
		return (Array.isArray(filter.filters) ? filter.filters : []).every((f: any) =>
			matchesMacroFilter(macro, segment, f),
		);
	if (kind === "or")
		return (Array.isArray(filter.filters) ? filter.filters : []).some((f: any) =>
			matchesMacroFilter(macro, segment, f),
		);
	if (kind === "not")
		return !matchesMacroFilter(macro, segment, filter.filter);
	if (kind === "latest-versions-only") return true;
	if (kind === "name") {
		const pattern = String(filter.regex ?? "");
		return safeRegexTest(pattern, undefined, macro.name) ?? macro.name.includes(pattern);
	}
	if (kind === "only-single-board")
		return (segment?.nodes.length ?? 0) === 1;
	if (kind === "board-type-whitelist") {
		const whitelist = Array.isArray(filter.whitelist) ? filter.whitelist : [];
		return (
			(segment?.nodes.length ?? 0) > 0 &&
			(segment?.nodes ?? []).every((node) => whitelist.includes(node.boardType))
		);
	}
	if (kind === "aggregate-metric-only") {
		if (segment?.nodes.length !== 1) return false;
		const state = segment.nodes[0]?.state as Record<string, any> | undefined;
		if (state?.["@type"] !== "ExpressionBoardStateV4") return false;
		if (state.action !== undefined && state.action !== "AGGREGATE")
			return false;
		if (!Array.isArray(state.expressions) || state.expressions.length !== 1)
			return false;
		if (
			Array.isArray(state.groupByExpressions) &&
			state.groupByExpressions.length > 0
		)
			return false;
		const params = Array.isArray(state.localParametersInfo)
			? state.localParametersInfo
			: [];
		return params.every((param: any) => param?.type === "COLUMN");
	}
	return true;
};

const touch = (a: Analysis) => {
	a.updatedAt = now();
	return a;
};

const formatDelimited = (
	columns: string[],
	rows: unknown[][],
	delimiter = ",",
) => {
	const escapeCell = (val: unknown) => {
		if (val === null || val === undefined) return "";
		const str = String(val);
		if (
			str.includes(delimiter) ||
			str.includes('"') ||
			str.includes("\n") ||
			str.includes("\r")
		)
			return `"${str.replace(/"/g, '""')}"`;
		return str;
	};
	const lines = [
		columns.map(escapeCell).join(delimiter),
		...rows.map((row) => row.map(escapeCell).join(delimiter)),
	];
	return `${lines.join("\n")}\n`;
};

const materializeDataset = async (
	datasetRid: string,
	name: string,
	folderRid: string,
	branchName: string,
	fields: Field[],
	columns: string[],
	rows: unknown[][],
) => {
	const stamp = now();
	const existingRes = resources.find((r) => r.rid === datasetRid);
	if (existingRes) {
		existingRes.name = name || existingRes.name;
		existingRes.updatedAt = stamp;
	} else {
		resources.push({
			rid: datasetRid,
			name: name || "Saved Dataset",
			type: "dataset",
			parent: folderRid || "ri.compass.main.folder.0",
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
		});
	}
	if (
		!branches.some(
			(b) => b.datasetRid === datasetRid && b.id === branchName,
		)
	)
		branches.push({
			id: branchName,
			rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
			datasetRid,
			parentBranchId: null,
			createdAt: stamp,
		});
	const txnRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	transactions.push({
		rid: txnRid,
		datasetRid,
		branchId: branchName,
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});
	const content = formatDelimited(columns, rows, ",");
	files.push({
		path: "part-00000.csv",
		datasetRid,
		transactionRid: txnRid,
		sizeBytes: Buffer.byteLength(content),
		content,
	});
	const existingSchema = schemas.find(
		(s) => s.datasetRid === datasetRid && s.branchId === branchName,
	);
	if (existingSchema) existingSchema.fields = fields;
	else schemas.push({ datasetRid, branchId: branchName, fields });
	notifyTransactionCommit(datasetRid);
	scheduleFlush();
};

const recordOf = (value: unknown): Record<string, unknown> =>
	value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

const migrateReport: Service["handle"] = async ({ body }) => {
	const input = recordOf(await body());
	const source = typeof input.reportRid === "string" ? reports.get(input.reportRid) : undefined;
	if (!source) return resourceNotFound(undefined, { reportRid: input.reportRid });
	await assertAccess(source.rid);
	const strategy = recordOf(recordOf(input.migrationStrategyDetails).createAnalysisFromReport);
	const folder = ridOf(strategy.folderRid);
	const name = strategy.analysisName;
	if (!folder || !resources.some((resource) => resource.rid === folder) || typeof name !== "string" || !name.trim() || !input.dashboard || !Object.keys(recordOf(input.dashboard)).length)
		return conjureErrorResponse("INVALID_ARGUMENT");
	await requireWrite(folder);
	const dashboard = { ...emptyDashboard(), ...structuredClone(input.dashboard as Partial<Dashboard>), version: 0 };
	const widgetStates = recordOf(input.contourWidgets);
	const boardSources = [];
	for (const [id, rawCell] of Object.entries(recordOf(dashboard.boardCells))) {
		const cell = recordOf(rawCell);
		const widget = recordOf(widgetStates[id]);
		const sourceRid = ridOf(widget.analysisRid);
		if (sourceRid) await assertAccess(sourceRid);
		const refRid = ridOf(widget.refRid ?? widget.pathRid ?? cell.refRid);
		const sourceAnalysis = analyses.get(sourceRid);
		const ref = sourceAnalysis?.refs.some((entry) => ridOf(entry) === refRid) ? getRef(refRid) : undefined;
		if (!ref) return resourceNotFound(undefined, { refRid });
		boardSources.push({ id, cell, ref });
	}
	if (Object.keys(recordOf(input.textCellMedia)).length) return conjureErrorResponse("INVALID_ARGUMENT");
	const markings = [
		...new Set([
			...(resources.find((resource) => resource.rid === source.rid)?.markings ?? []),
			...(Array.isArray(strategy.markings) ? strategy.markings.map(ridOf).filter(Boolean) : []),
		]),
	];
	const analysis = create(name, folder, null, markings);
	analysis.defaultAnalysisView = "DASHBOARD";
	analysis.parameters = Object.entries(recordOf(input.parameterOverrides)).map(([id, value]) => ({ ...recordOf(value), id: { id } }));
	analysis.ungroupedParametersOrdering = analysis.parameters.map((parameter) => idOf(parameter.id));
	for (const { id, cell, ref } of boardSources) {
		const copy = cloneRef(ref);
		analysis.refs.push(copy.id);
		dashboard.boardCells[id] = { ...cell, refRid: copy.id.rid };
	}
	dashboards.set(analysis.id.rid, dashboard);
	return json({ analysisRid: analysis.id.rid });
};

const routes: Service = {
	name: "contour",
	prefix,
	handle: async (ctx) => {
		const { path, method, url, body } = ctx;
		const rest = path.slice(prefix.length);
		const q = url.searchParams;
		const segs = rest.split("/").filter(Boolean);

		if (method === "POST" && rest === "/report-to-dashboard/migrate-from-reports")
			return migrateReport(ctx);

		if (rest === "/preferences/frontend-configuration")
			return json({
				enabledBoards,
				cellLevelAclsEnabled: false,
				boardConfigurations: Object.fromEntries(
					enabledBoards.map((type) => [type, {}]),
				),
				client: {
					boardResultsPoll: {
						delayMs: 250,
						exponentialDelay: false,
						maxDelayMs: 1000,
						shouldTimeout: true,
						timeoutSeconds: 60,
					},
				},
				formatter: {},
				exports: {},
				instance: "fossantir",
				timezone: "UTC",
			});
		if (segs[0] === "segments" && method === "GET" && segs[1]) {
			const segment = segments.get(segs[1]);
			return segment
				? json(segment)
				: json(
						{
							errorCode: "NOT_FOUND",
							errorName: "Default:NotFound",
							parameters: {},
						},
						{ status: 404 },
					);
		}
		if (segs[0] === "macros") {
			if (rest === "/macros/v3/search" && method === "POST") {
				const filter = await body();
				return json(
					[...macros.values()].filter((macro) =>
						matchesMacroFilter(
							macro,
							segments.get(macro.segmentRid.rid),
							filter,
						),
					),
				);
			}
			if (
				method === "GET" &&
				segs[1] === "v3" &&
				segs[2] === "unique-name" &&
				segs[3]
			) {
				const target = decodeURIComponent(segs[3]);
				return json(![...macros.values()].some((macro) => macro.name === target));
			}
			if (method === "GET" && segs[1] === "v3" && !segs[2])
				return json([...macros.values()]);
			if (
				method === "POST" &&
				segs[1] === "v3" &&
				segs[2] === "compatible-with-schema-of"
			)
				return json([...macros.values()]);
			if (
				(method === "POST" && segs[1] === "v3" && segs[2] === "create") ||
				(method === "POST" &&
					(segs[1] === "create-in-folder" ||
						segs[1] === "create-in-folder-with-markings"))
			) {
				const b = (await body()) ?? {};
				const macroRid = `ri.contour.main.macro.${crypto.randomUUID()}`;
				const segment = buildSegment(b);
				const name = String(
					b.macroName ?? b.name ?? b.macroDisplayName ?? "Untitled macro",
				);
				const displayName = String(
					b.macroDisplayName ?? b.displayName ?? name,
				);
				const description = String(
					b.macroDescription ?? b.description ?? "",
				);
				const provenance = buildProvenance(b);
				const macro: MacroRecord = {
					rid: { rid: macroRid },
					segmentRid: segment.rid,
					name,
					displayName,
					description,
					version: 1,
					permissions: {
						shareMode: b.permissions?.shareMode ?? "EVERYONE",
						organizationRids: Array.isArray(b.permissions?.organizationRids)
							? b.permissions.organizationRids
							: [],
					},
					metadata: {
						authoring: { creator: { id: me.id } },
						provenance,
					},
					provenance: {
						analysisRid: provenance.analysisRid,
						refRid: provenance.refRid,
						originalPathHead: provenance.originalPathHead,
					},
					logic: { segmentRid: segment.rid },
				};
				macros.set(macroRid, macro);
				const folderRid =
					segs[1]?.startsWith("create-in-folder") ? segs[2] : ridOf(b.parentRid);
				if (folderRid && !resources.some((r) => r.rid === macroRid)) {
					const stamp = now();
					resources.push({
						rid: macroRid,
						name: displayName,
						type: "contour-macro" as never,
						parent: folderRid,
						createdBy: me.id,
						createdAt: stamp,
						updatedAt: stamp,
					});
				}
				return json({
					rid: macroRid,
					segmentRid: segment.rid,
					name,
					displayName,
					description,
				});
			}
			if (
				(method === "POST" && segs[1] === "v3" && segs[2] === "update") ||
				(method === "PUT" && segs[1] === "v3" && segs[2])
			) {
				const b = (await body()) ?? {};
				const macroRid =
					(segs[2] !== "update" ? segs[2] : undefined) ||
					ridOf(b.rid) ||
					`ri.contour.main.macro.${crypto.randomUUID()}`;
				const existing = macros.get(macroRid);
				if (!existing)
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "Default:NotFound",
							parameters: {},
						},
						{ status: 404 },
					);
				if (typeof b.displayName === "string")
					existing.displayName = b.displayName;
				if (typeof b.macroDisplayName === "string")
					existing.displayName = b.macroDisplayName;
				if (typeof b.name === "string") existing.name = b.name;
				if (typeof b.macroName === "string") existing.name = b.macroName;
				if (typeof b.description === "string")
					existing.description = b.description;
				if (typeof b.macroDescription === "string")
					existing.description = b.macroDescription;
				if (b.permissions && typeof b.permissions === "object")
					existing.permissions = {
						shareMode:
							b.permissions.shareMode ?? existing.permissions.shareMode,
						organizationRids: Array.isArray(b.permissions.organizationRids)
							? b.permissions.organizationRids
							: existing.permissions.organizationRids,
					};
				const segReq = b.segmentUpdateRequest ?? (b.ephemeralBoardStatesByNodeId ? b : undefined);
				if (segReq && typeof segReq === "object") {
					const segment = buildSegment(segReq);
					const provenance = buildProvenance(segReq);
					existing.segmentRid = segment.rid;
					existing.logic = { segmentRid: segment.rid };
					existing.metadata.provenance = provenance;
					existing.provenance = {
						analysisRid: provenance.analysisRid,
						refRid: provenance.refRid,
						originalPathHead: provenance.originalPathHead,
					};
				}
				existing.version += 1;
				return json({ rid: existing.rid.rid, segmentRid: existing.segmentRid });
			}
			if (method === "DELETE" && segs[1] === "v3" && segs[2]) {
				if (!macros.delete(segs[2]))
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "Default:NotFound",
							parameters: {},
						},
						{ status: 404 },
					);
				return noContent();
			}
			if (method === "GET") {
				const macroRid = segs[1] === "v3" ? segs[2] : segs[1];
				const macro = macroRid ? macros.get(macroRid) : undefined;
				return macro
					? json(macro)
					: json(
							{
								errorCode: "NOT_FOUND",
								errorName: "Default:NotFound",
								parameters: {},
							},
							{ status: 404 },
						);
			}
		}
		if (rest === "/preferences/expression-functions")
			return json(expressionFunctionList);

		if (segs[0] === "export") {
			if (method === "GET" && segs.at(-1) === "checkPermission") {
				const refsIdx = segs.indexOf("refs");
				const nodesIdx = segs.indexOf("nodes");
				const ref = getRef(refsIdx >= 0 ? (segs[refsIdx + 1] ?? "") : "");
				const nodeId = nodesIdx >= 0 ? segs[nodesIdx + 1] : undefined;
				if (!ref?.nodes.some((node) => node.id === nodeId))
					return json(
						{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
						{ status: 404 },
					);
				return json({ type: "permissionGranted", permissionGranted: {} });
			}
			if (
				method === "POST" &&
				(segs.at(-1) === "create-v3" || segs.at(-1) === "create")
			) {
				const refsIdx = segs.indexOf("refs");
				const nodesIdx = segs.indexOf("nodes");
				const refRid = refsIdx >= 0 ? (segs[refsIdx + 1] ?? "") : "";
				const nodeId = nodesIdx >= 0 ? (segs[nodesIdx + 1] ?? "") : "";
				const ref = getRef(refRid);
				const b = (await body()) ?? {};
				const overrides =
					b.boardStateOverrides && typeof b.boardStateOverrides === "object"
						? b.boardStateOverrides
						: {};
				const evaluated =
					ref &&
					(await evaluateNodeData(
						ref,
						nodeId,
						overrides,
						b.parameters ?? b,
					));
				if (!ref || !evaluated)
					return json(
						{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
						{ status: 404 },
					);
				const exportType =
					typeof b.exportType === "string" ? b.exportType : "CSV";
				const delimiter = exportType.toUpperCase() === "TSV" ? "\t" : ",";
				const content = formatDelimited(
					evaluated.columns,
					evaluated.rows,
					delimiter,
				);
				const jobId = crypto.randomUUID();
				exportJobs.set(jobId, {
					jobId,
					refRid,
					nodeId,
					exportType,
					status: "SUCCESS",
					content,
					createdAt: now(),
				});
				return json({ jobId });
			}
			if (
				method === "GET" &&
				(segs.at(-1) === "status-v3" || segs.at(-1) === "status")
			) {
				const jobsIdx = segs.indexOf("jobs");
				const refsIdx = segs.indexOf("refs");
				const jobId = jobsIdx >= 0 ? (segs[jobsIdx + 1] ?? "") : "";
				const refRid = refsIdx >= 0 ? segs[refsIdx + 1] : undefined;
				const job = exportJobs.get(jobId);
				if (!job || (refRid && job.refRid !== refRid))
					return json(
						{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
						{ status: 404 },
					);
				return json({ status: job.status, jobId: job.jobId });
			}
			if (
				method === "GET" &&
				(segs.at(-1) === "download" ||
					(segs.at(-2) === "download" && segs.at(-1) === "v2"))
			) {
				const jobsIdx = segs.indexOf("jobs");
				const jobId = jobsIdx >= 0 ? (segs[jobsIdx + 1] ?? "") : "";
				const fileName =
					segs.at(-1) === "v2"
						? decodeURIComponent(segs[jobsIdx + 2] ?? "export.csv")
						: "export.csv";
				const job = exportJobs.get(jobId);
				if (!job)
					return json(
						{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
						{ status: 404 },
					);
				const contentType =
					job.exportType.toUpperCase() === "TSV"
						? "text/tab-separated-values; charset=utf-8"
						: "text/csv; charset=utf-8";
				return new Response(job.content, {
					headers: {
						"content-type": contentType,
						"content-disposition": `attachment; filename="${fileName}"`,
					},
				});
			}
		}

		if (segs[0] === "datasets" && segs.includes("refs")) {
			const request = segs[1] === "batch" ? await body() : undefined;
			const entries = request
				? Array.isArray(request) ? request : (request.datasetUpdatableRequests ?? request.refRids ?? request.refs)
				: [segs[segs.indexOf("refs") + 1]];
			const wanted = new Set((Array.isArray(entries) ? entries : []).map((entry) => ridOf(entry?.refId ?? entry?.refRid ?? entry)));
			const operation = /\/(?:update-|save-as-|enable-project-scope)/.test(rest) ? WRITE : READ;
			for (const analysis of analyses.values())
				if (analysis.refs.some((entry) => wanted.has(ridOf(entry)))) await assertAccess(analysis.id.rid, operation);
		}
		if (method === "POST" && segs.at(-1) === "are-source-datasets-outdated") {
			const request = await body();
			const refsIdx = segs.indexOf("refs");
			const nodesIdx = segs.indexOf("nodes");
			const entries =
				segs[1] === "batch"
					? request.datasetUpdatableRequests
					: [
							{
								refId: { rid: refsIdx >= 0 ? segs[refsIdx + 1] : segs[2] },
								nodeId: { id: nodesIdx >= 0 ? segs[nodesIdx + 1] : segs[4] },
							},
						];
			if (!Array.isArray(entries))
				return json(
					{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
					{ status: 404 },
				);
			const results = entries.map((entry) =>
				nodeUpdateStatus(entry.refId?.rid, entry.nodeId?.id),
			);
			if (results.some((result) => !result))
				return json(
					{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
					{ status: 404 },
				);
			return json(segs[1] === "batch" ? results : results[0]);
		}
		if (method === "PUT" && segs.at(-1) === "update-outdated-datasets") {
			const refsIdx = segs.indexOf("refs");
			const nodesIdx = segs.indexOf("nodes");
			const refRid = refsIdx >= 0 ? (segs[refsIdx + 1] ?? "") : (segs[2] ?? "");
			const nodeId = nodesIdx >= 0 ? segs[nodesIdx + 1] : undefined;
			const ref = getRef(refRid);
			if (!ref || !markUpdated(refRid, nodeId))
				return json(
					{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
					{ status: 404 },
				);
			bump(ref);
			return json({
				updated: true,
				updatedRef: refView(ref),
				updatedDownstreamRefs: { refToNodeMap: {} },
			});
		}
		if (
			method === "POST" &&
			segs[0] === "datasets" &&
			segs[1] === "batch" &&
			(segs[3] === "update-outdated-datasets" ||
				segs[3] === "update-outdated-datasets-for-ref-rids")
		) {
			const request = await body();
			const byRid = segs[3] === "update-outdated-datasets-for-ref-rids";
			const entries = Array.isArray(request?.datasetUpdatableRequests)
				? request.datasetUpdatableRequests
				: Array.isArray(request?.refRids)
					? request.refRids
					: Array.isArray(request) ? request : undefined;
			if (!entries || entries.some((entry) => entry === null || entry === undefined))
				return conjureErrorResponse("INVALID_ARGUMENT");
			if (entries.some((entry) => !getRef(ridOf(entry.refId ?? entry.refRid ?? entry))))
				return resourceNotFound();
			return json(entries.map((entry) => {
				const refRid = ridOf(entry.refId ?? entry.refRid ?? entry);
				const ref = getRef(refRid);
				const nodeId = entry.nodeId?.id ?? entry.nodeId;
				if (!ref || !markUpdated(refRid, byRid ? undefined : nodeId))
					return { updated: false };
				bump(ref);
				return { updated: true, updatedRef: refView(ref), updatedDownstreamRefs: { refToNodeMap: {} } };
			}));
		}

		if (segs[0] === "datasets") {
			const refsIdx = segs.indexOf("refs");
			const nodesIdx = segs.indexOf("nodes");
			const refRid = refsIdx >= 0 ? (segs[refsIdx + 1] ?? "") : "";
			const nodeId = nodesIdx >= 0 ? (segs[nodesIdx + 1] ?? "") : "";
			const last = segs.at(-1);

			if (method === "POST" && last === "get-latest-upstream-transactions")
				return json({ boardStateOverrides: {} });
			if (method === "GET" && (last === "source-dataset-partitioning" || last === "get-dataset-partition-warnings")) {
				const ref = getRef(refRid);
				if (!ref) return resourceNotFound(undefined, { refId: refRid });
				const root = chainTo(ref, ref.head.id)[0];
				const description = root?.boardState.startingSetDescription;
				const datasetRid = sourceDatasetOf(description);
				const branchName = description?.identifier?.split(":")[1] ?? "master";
				const branch = datasetRid && resolveBranch(datasetRid, branchName);
				const sourceFiles = datasetRid && branch ? activeFiles(datasetRid, branch) : [];
				const columns = [...new Set(sourceFiles.flatMap((file) =>
					file.path.split("/").slice(0, -1).flatMap((part) => {
						const match = /^([^=]+)=.+$/.exec(part);
						return match ? [match[1]] : [];
					}),
				))];
				if (last === "get-dataset-partition-warnings") {
					const schema = schemas.find((entry) => entry.datasetRid === datasetRid && entry.branchId === branch);
					return json(columns.filter((column) => !schema?.fields.some((field) => field.name === column)).map((column) => ({ datasetRid, column, message: `Partition column ${column} is absent from the dataset schema` })));
				}
				return json({ isPartitioned: columns.length > 0, partitionColumns: columns, partitionInfo: columns.length ? [{ type: "hive", hive: { columns } }] : [] });
			}
			if (method === "GET" && last === "uses-project-scope")
				return json(
					projectScopedAnalyses.has(segs[2] ?? "") ||
						(analyses.get(segs[2] ?? "")?.refs ?? []).some((ref) =>
							projectScopedRefs.has(ridOf(ref)),
						),
				);
			if (method === "PUT" && last === "enable-project-scope") {
				if (segs[1] === "analysis" && segs[2]) {
					if (!analyses.has(segs[2])) return resourceNotFound();
					projectScopedAnalyses.add(segs[2]);
					for (const r of analyses.get(segs[2])?.refs ?? [])
						projectScopedRefs.add(ridOf(r));
				} else if (refRid) {
					if (!getRef(refRid)) return resourceNotFound();
					projectScopedRefs.add(refRid);
				}
				return json(true);
			}
			if (
				method === "POST" &&
				segs[1] === "analysis" &&
				segs[2] &&
				last === "try-update-outdated-datasets"
			) {
				const analysis = analyses.get(segs[2]);
				const analysisRefs = (analysis?.refs ?? [])
					.map((r) => getRef(ridOf(r)))
					.filter((r): r is Ref => r !== undefined);
				for (const r of analysisRefs) {
					markUpdated(r.id.rid);
					bump(r);
				}
				return json({
					type: "updatedAnalysis",
					updatedAnalysis: {
						refs: analysisRefs.map((r) => ({
							id: r.id.rid,
							name: r.name,
							head: r.head.id,
							graphId: r.id.rid,
							version: r.version.version,
						})),
					},
				});
			}
			if (
				method === "POST" &&
				segs[1] === "analysis" &&
				segs[2] &&
				segs.length === 3
			) {
				const analysis = analyses.get(segs[2]);
				const analysisRefs = (analysis?.refs ?? [])
					.map((r) => getRef(ridOf(r)))
					.filter((r): r is Ref => r !== undefined);
				for (const r of analysisRefs) {
					markUpdated(r.id.rid);
					bump(r);
				}
				return json(analysisRefs.map(refView));
			}
			if (method === "POST" && last === "can-save-as-dataset") {
				const ref = getRef(refRid);
				if (!ref || (nodeId && !ref.nodes.some((n) => n.id === nodeId)))
					return json(
						{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
						{ status: 404 },
					);
				return json({ isSaveable: true, humanReadableReason: null });
			}
			if (method === "POST" && last === "dataset-saving-info") {
				const ref = getRef(refRid);
				if (!ref || (nodeId && !ref.nodes.some((n) => n.id === nodeId)))
					return json(
						{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
						{ status: 404 },
					);
				return json({
					canSaveNodeAsDataset: {
						isSaveable: true,
						humanReadableReason: null,
					},
					refUsesProjectScope: projectScopedRefs.has(refRid),
				});
			}
			if (
				method === "PUT" &&
				(last === "save-as-dataset-v1" ||
					last === "save-as-dataset" ||
					last === "save-as-user-scoped-dataset")
			) {
				const ref = getRef(refRid);
				const b = (await body()) ?? {};
				const targetNodeId = nodeId || ref?.head.id || "";
				const evaluated =
					ref &&
					(await evaluateNodeData(ref, targetNodeId, {}, b.parameters ?? b, null));
				if (!ref || !evaluated)
					return json(
						{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
						{ status: 404 },
					);
				const datasetRid =
					ridOf(b.datasetId ?? b.datasetRid) ||
					`ri.foundry.main.dataset.${crypto.randomUUID()}`;
				const datasetName = String(
					b.datasetName ?? b.name ?? ref.name ?? "Saved Dataset",
				);
				const folderRid =
					ridOf(b.folderRid ?? b.parentFolderRid ?? b.parentRid) ||
					"ri.compass.main.folder.0";
				const branchName = String(b.branch ?? "master");
				await materializeDataset(
					datasetRid,
					datasetName,
					folderRid,
					branchName,
					evaluated.fields,
					evaluated.columns,
					evaluated.rows,
				);
				const info: SavedDatasetInfo = {
					datasetId: { rid: datasetRid },
					branch: branchName,
					refId: { rid: refRid },
					nodeId: { id: targetNodeId },
					parametersByBranch: {
						[branchName]: b.parameters ?? { parameters: {} },
					},
				};
				savedDatasets.set(refRid, info);
				return json(info);
			}
			if (
				method === "PUT" &&
				(last === "update-saved-dataset" || last === "update-saved-dataset-v2")
			) {
				const ref = getRef(refRid);
				const existing = savedDatasets.get(refRid);
				if (existing) await requireWrite(existing.datasetId.rid);
				const b = (await body()) ?? {};
				const targetNodeId = nodeId || ref?.head.id || "";
				const evaluated =
					ref &&
					(await evaluateNodeData(ref, targetNodeId, {}, b.parameters ?? b, null));
				if (!ref || !evaluated)
					return json(
						{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
						{ status: 404 },
					);
				const datasetRid =
					existing?.datasetId.rid ??
					(ridOf(b.datasetId ?? b.datasetRid) ||
						`ri.foundry.main.dataset.${crypto.randomUUID()}`);
				const branchName = String(b.branch ?? existing?.branch ?? "master");
				const existingRes = resources.find((r) => r.rid === datasetRid);
				await materializeDataset(
					datasetRid,
					existingRes?.name ?? ref.name ?? "Saved Dataset",
					existingRes?.parent ?? "ri.compass.main.folder.0",
					branchName,
					evaluated.fields,
					evaluated.columns,
					evaluated.rows,
				);
				const info: SavedDatasetInfo = {
					datasetId: { rid: datasetRid },
					branch: branchName,
					refId: { rid: refRid },
					nodeId: { id: targetNodeId },
					parametersByBranch: {
						...(existing?.parametersByBranch ?? {}),
						[branchName]: b.parameters ?? { parameters: {} },
					},
				};
				savedDatasets.set(refRid, info);
				return json(info);
			}
			if (
				method === "POST" &&
				segs[1] === "batch" &&
				last === "saved-dataset"
			) {
				const b = await body();
				const rids = (
					Array.isArray(b) ? b : (b?.refRids ?? b?.refs ?? [])
				)
					.map(ridOf)
					.filter(Boolean);
				return json(rids.map((rid: string) => savedDatasets.get(rid) ?? null));
			}
			if (method === "GET" && last === "saved-dataset")
				return json(savedDatasets.get(refRid) ?? null);
		}

		if (rest.startsWith("/column-stats/")) {
			const paramEnum = rest.match(
				/^\/column-stats\/analyses\/([^/]+)\/parameters\/([^/]+)\/enumerate$/,
			);
			if (paramEnum && method === "GET") {
				const [, analysisId, parameterId] = paramEnum;
				const analysis = analyses.get(decodeURIComponent(analysisId));
				const param = analysis?.parameters.find(
					(p) => (p.id as { id: string })?.id === decodeURIComponent(parameterId),
				) as Record<string, any> | undefined;
				const enumInfo =
					param?.enumerationInfo ??
					param?.columnEnumeration ??
					param?.enumeration;
				const ds = enumInfo?.dataset ?? enumInfo?.table ?? enumInfo;
				const rid = ds?.rid ?? ds?.datasetRid ?? "";
				const branch = ds?.branch ?? "master";
				const column = ds?.column ?? param?.column ?? "";
				if (rid && column) {
					const delegated = await handlePaths({
						method: "POST",
						segs: ["column-stats", "enumerate"],
						url,
						body: async () => ({
							owningRid: decodeURIComponent(analysisId),
							setDescription: {
								type: "initial",
								identifier: `${rid}:${branch}`,
							},
							column,
						}),
					});
					if (delegated) return delegated;
				}
			}
		}

		const paths = await handlePaths({ method, segs, url, body });
		if (paths) return paths;
		const preview = rest.match(
			/^\/dataset-preview\/v2\/([^/]+)\/branches\/([^/]+)\/async$/,
		);
		if (preview && method === "GET") {
			const [, rid, branch] = preview;
			return handleDatasetPreviewSyncOrAsync(
				decodeURIComponent(rid),
				decodeURIComponent(branch),
				url,
			);
		}

		if (segs[0] === "analyses") {
			const sub = segs.slice(1);
			if (
				method === "POST" &&
				(sub[0] === "create-analysis" || sub[0] === "create-autosaved-analysis") &&
				(sub.length === 1 || (sub.length === 2 && ["v2", "v3", "v4"].includes(sub[1])))
			) {
				const rid = q.get("analysisRid");
				if (rid && analyses.has(rid)) return conjureErrorResponse("CONFLICT");
				const analysis = create(
					q.get("name") ?? "Untitled analysis",
					q.get("parentFolderId"),
					rid,
					q.getAll("markings"),
				);
				if (sub[0] === "create-autosaved-analysis") {
					analysis.autosaved = true;
					analysis.contextRid = q.get("contextRid") ?? undefined;
				}
				return json(analysis.id);
			}
			if (method === "POST" && sub.length === 0)
				return json(
					create(
						"Untitled analysis",
						q.get("parentFolderId"),
						q.get("analysisRid"),
						[],
					).id,
				);
			if (method === "POST" && sub[0] === "create-analysis-with-ref") {
				const b = await body();
				const rid = q.get("analysisRid");
				if (rid && analyses.has(rid)) return conjureErrorResponse("CONFLICT");
				const refRid = ridOf(b?.refId ?? b?.refRid ?? b?.ref?.id ?? b);
				let ref = refRid ? getRef(refRid) : undefined;
				if (refRid && !ref) return resourceNotFound(undefined, { refRid });
				if (!ref) {
					const response = await handlePaths({
						method: "POST",
						segs: ["refs"],
						url,
						body: async () => b?.refRequest ?? b,
					});
					if (!response?.ok) return response ?? conjureErrorResponse("INVALID_ARGUMENT");
					const created = await response.json();
					ref = getRef(created.id.rid);
				}
				if (!ref) return conjureErrorResponse("INVALID_ARGUMENT");
				const analysis = create(
					q.get("name") ?? "Untitled analysis",
					q.get("parentFolderId"),
					rid,
					q.getAll("markings"),
				);
				analysis.refs.push(ref.id);
				return json(analysis);
			}
			if (
				method === "POST" &&
				(sub[0] === "required-parameters" ||
					sub[0] === "required-parameters-by-node")
			) {
				const requests = ((await body()) ?? []) as Array<{
					analysisRid?: string;
				}>;
				const list = Array.isArray(requests) ? requests : [];
				const parametersOf = (request: { analysisRid?: string }) =>
					analyses.get(request.analysisRid ?? "")?.parameters ?? [];
				if (sub[0] === "required-parameters")
					return json(
						list.flatMap((request) =>
							requiredParameters(parametersOf(request), request),
						).filter(
							(parameter, index, all) =>
								all.findIndex(
									(other) => parameterKey(other.id) === parameterKey(parameter.id),
								) === index,
						),
					);
				return json(
					Object.assign(
						{},
						...list.map((request) =>
							requiredParametersByNode(parametersOf(request), [request]),
						),
					),
				);
			}

			const analysis = analyses.get(sub[0] ?? "");
			if (!analysis) {
				if (sub.length === 1 || ["copy", "metadata", "refs", "session", "tags", "row-level-acl-info"].includes(sub[1]))
					return resourceNotFound("Contour:DatasetViewNotFound", { analysisId: sub[0] });
				return undefined;
			}

			if (method === "POST" && sub[1] === "session" && sub.length === 4 && sub[3] === "try-fix-out-of-sync-refs") {
				const validRefs = analysis.refs.filter((entry) => getRef(ridOf(entry)));
				let repaired = validRefs.length !== analysis.refs.length;
				analysis.refs = validRefs;
				for (const entry of validRefs) {
					const ref = getRef(ridOf(entry));
					if (ref && !ref.nodes.some((node) => node.id === ref.head.id)) {
						const head = ref.nodes.at(-1);
						if (head) { ref.head = { id: head.id }; bump(ref); repaired = true; }
					}
				}
				touch(analysis);
				return json(repaired
					? { type: "fixedOutOfSyncRefs", fixedOutOfSyncRefs: { refs: validRefs } }
					: { type: "noOutOfSyncRefsInAnalysis", noOutOfSyncRefsInAnalysis: {} });
			}
			if (method === "PUT" && sub[1] === "session" && sub[3] === "metadata" && sub.length === 5 && sub[4] === "try-set-analysis-should-autopropagate") {
				const lock = locks.get(analysis.id.rid);
				if (lock && lock.expiresAt > Date.now() && lock.sessionId !== sub[2])
					return json({ errorCode: "CONFLICT", errorName: "Default:Conflict", parameters: {} }, { status: 409 });
				analysis.shouldAnalysisAutopropagate = true;
				return json(touch(analysis));
			}
			const op = sub[1];
			if (method === "GET" && sub.length === 1) {
				analysis.name =
					resources.find((resource) => resource.rid === analysis.id.rid)
						?.name ?? analysis.name;
				return json(analysis);
			}
			if (method === "GET" && op === "row-level-acl-info") {
				const datasetRids = analysis.refs.flatMap((entry) =>
					getRef(ridOf(entry))?.nodes.flatMap((node) => {
						const rid = sourceDatasetOf(node.boardState.startingSetDescription);
						return rid ? [rid] : [];
					}) ?? []);
				return json({ hasRowLevelAcl: Boolean(policyOf(analysis.id.rid)) || datasetRids.some((rid) => Boolean(policyOf(rid))) });
			}
			if (method === "POST" && op === "refs" && sub[3] === "destination" && sub[5] === "copy") {
				const destination = analyses.get(sub[4] ?? "");
				const source = getRef(sub[2] ?? "");
				if (!destination || !source || !analysis.refs.some((entry) => ridOf(entry) === source.id.rid))
					return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: {} }, { status: 404 });
				await requireWrite(destination.id.rid);
				const sourceNodeId = q.get("sourceNodeId");
				if (sourceNodeId && !source.nodes.some((node) => node.id === sourceNodeId))
					return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: {} }, { status: 404 });
				const selected = sourceNodeId
					? { ...source, nodes: chainTo(source, sourceNodeId), head: { id: sourceNodeId }, redo: [] }
					: source;
				const siblings = analysis.refs.flatMap((entry) => getRef(ridOf(entry)) ?? []);
				const dependencies = q.get("copyDependentRefs") === "true" ? dependenciesOf(selected, siblings) : [];
				const copies = cloneRefs([...dependencies, selected]).map((copied) => copied.id);
				destination.refs.push(...copies);
				touch(destination);
				return json(copies.at(-1));
			}
			if (method === "POST" && op === "copy") {
				const newRid = q.get("newAnalysisRid") ?? q.get("analysisRid");
				if (newRid && analyses.has(newRid)) return conjureErrorResponse("CONFLICT");
				const copy = create(
					`${analysis.name} (copy)`,
					q.get("parentFolderId") ??
						resources.find((resource) => resource.rid === analysis.id.rid)
							?.parent ??
						null,
					newRid,
					[...analysis.markings],
				);
				const request = await body();
				const wanted: unknown = request?.refsToCopy;
				const refRid = (entry: any): string =>
					ridOf(entry) || ridOf(entry?.id);
				const copiedSources = analysis.refs
					.filter(
						(entry) =>
							!Array.isArray(wanted) ||
							wanted.some((item) => refRid(item) === refRid(entry)),
					)
					.flatMap((entry) => getRef(refRid(entry)) ?? []);
				copy.refs = cloneRefs(copiedSources).map((cloned) => cloned.id);
				const refMap = new Map(copiedSources.map((source, index) => [source.id.rid, ridOf(copy.refs[index])]));
				for (const field of ["respectParameterGroupOrdering", "shouldUseCreatorForPermissions", "shouldAnalysisUpdateOnOpen", "shouldAnalysisAutopropagate", "defaultAnalysisView", "defaultAnalysisViewMode", "forceDashboardForViewers", "displayTimezone", "shouldUseBrowserTimezone", "tags"] as const)
					Object.assign(copy, { [field]: structuredClone(analysis[field]) });
				copy.parameters = structuredClone(analysis.parameters);
				copy.parameterGroups = structuredClone(analysis.parameterGroups);
				copy.ungroupedParametersOrdering = [
					...analysis.ungroupedParametersOrdering,
				];
				const copiedDashboard = structuredClone(
					dashboards.get(analysis.id.rid) ?? emptyDashboard(),
				);
				for (const cell of Object.values(copiedDashboard.boardCells ?? {})) {
					const mapped = refMap.get((cell as { refRid: string }).refRid);
					if (mapped) (cell as { refRid: string }).refRid = mapped;
				}
				dashboards.set(copy.id.rid, copiedDashboard);
				return json({ newAnalysisId: copy.id, analysis: copy });
			}
			if (method === "PUT" && op === "tags") {
				const b = await body();
				const tags = Array.isArray(b) ? b : b?.tags;
				if (!Array.isArray(tags)) return conjureErrorResponse("INVALID_ARGUMENT");
				analysis.tags = tags;
				touch(analysis);
				return noContent();
			}
			if (method === "PUT" && op === "metadata") {
				const field = sub[2];
				const arg = sub[3];
				if (![
					"parameters", "parameterGroups", "reorder", "name",
					"should-use-creator-for-permissions", "set-analysis-should-update-on-open",
					"set-analysis-should-autopropagate", "set-default-analysis-view",
					"set-default-analysis-view-mode", "set-analysis-force-dashboard-for-viewers",
					"set-display-timezone",
				].includes(field)) return undefined;
				if (field === "parameters" && arg === "ungrouped-ordering") {
					const next = await body();
					const ordering = next?.parametersOrdering ?? next;
					if (!Array.isArray(ordering)) return conjureErrorResponse("INVALID_ARGUMENT");
					analysis.ungroupedParametersOrdering = ordering;
				} else if (field === "parameters" && arg) {
					const next = await body();
					const parameter = analysis.parameters.find(
						(parameter) => idOf(parameter.id) === arg,
					);
					if (!parameter) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: {} }, { status: 404 });
					Object.assign(parameter, next, { id: parameter.id });
				}
				if (field === "parameterGroups" && arg !== "ordering") {
					const next = await body();
					if (!arg) {
						const groups = next?.parameterGroups ?? next;
						if (!Array.isArray(groups) || groups.some((group) => !group || !idOf(group.id)))
							return conjureErrorResponse("INVALID_ARGUMENT");
						analysis.parameterGroups = groups;
					} else {
						const group = analysis.parameterGroups.find((group) => idOf((group as { id: unknown }).id) === arg);
						if (!group) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: {} }, { status: 404 });
						Object.assign(group as object, next, { id: (group as { id: unknown }).id });
					}
				}
				if (field === "reorder") {
					const next = await body();
					const entries = Array.isArray(next) ? next : next?.refRids ?? next?.refs;
					if (!Array.isArray(entries)) return conjureErrorResponse("INVALID_ARGUMENT");
					const ordering = entries.map(ridOf);
					const attached = new Set(analysis.refs.map(ridOf));
					if (new Set(ordering).size !== ordering.length || ordering.some((rid) => !attached.has(rid)))
						return conjureErrorResponse("INVALID_ARGUMENT");
					const positions = new Map(ordering.map((rid: string, index: number) => [rid, index]));
					analysis.refs.sort((a, b) => (positions.get(ridOf(a)) ?? ordering.length) - (positions.get(ridOf(b)) ?? ordering.length));
				}

				if (field === "name") {
					const raw = ctx.req.bodyUsed ? "" : (await ctx.req.text()).trim();
					const parsed: unknown = (() => {
						try {
							return JSON.parse(raw);
						} catch {
							return raw;
						}
					})();
					const b = raw ? parsed : await body();
					const name = typeof b === "string" ? b : b?.name;
					if (typeof name === "string" && name) analysis.name = name;
				}
				if (field === "should-use-creator-for-permissions")
					analysis.shouldUseCreatorForPermissions = arg === "true";
				if (field === "set-analysis-should-update-on-open")
					analysis.shouldAnalysisUpdateOnOpen = arg === "true";
				if (field === "set-analysis-should-autopropagate")
					analysis.shouldAnalysisAutopropagate = arg === "true";
				if (field === "set-default-analysis-view" && arg)
					analysis.defaultAnalysisView = arg as Analysis["defaultAnalysisView"];
				if (field === "set-default-analysis-view-mode" && arg)
					analysis.defaultAnalysisViewMode = arg;
				if (field === "set-analysis-force-dashboard-for-viewers")
					analysis.forceDashboardForViewers = arg === "true";
				if (field === "set-display-timezone" && arg) {
					analysis.displayTimezone = decodeURIComponent(sub.slice(3, -1).join("/"));
					analysis.shouldUseBrowserTimezone = sub.at(-1) === "true";
				}
				if (field === "parameterGroups" && sub[3] === "ordering")
					analysis.respectParameterGroupOrdering = sub[4] === "true";
				touch(analysis);
				const renamed = resources.find((x) => x.rid === analysis.id.rid);
				if (renamed) {
					renamed.name = analysis.name;
					renamed.updatedAt = analysis.updatedAt;
					scheduleFlush();
				}
				return json(analysis);
			}
			if (method === "POST" && op === "metadata") {
				if (!(["refs", "batch-refs"].includes(sub[2]) || (["parameters", "parameterGroups"].includes(sub[2]) && sub[3] === "add"))) return undefined;
				const b = await body();
				if (sub[2] === "parameters" && sub[3] === "add")
					analysis.parameters.push({
						...b,
						active: true,
						id: { id: crypto.randomUUID() },
					});
				if (sub[2] === "parameterGroups" && sub[3] === "add")
					analysis.parameterGroups.push({ ...b, id: crypto.randomUUID() });
				if (sub[2] === "refs" || sub[2] === "batch-refs") {
					const entries = sub[2] === "refs" ? [b] : Array.isArray(b) ? b : b?.refs;
					if (!Array.isArray(entries)) return conjureErrorResponse("INVALID_ARGUMENT");
					for (const entry of entries) {
						const refRid = ridOf(entry?.refId ?? entry);
						if (!refRid) return conjureErrorResponse("INVALID_ARGUMENT");
						if (!getRef(refRid)) return resourceNotFound(undefined, { refRid });
					}
					for (const entry of entries) {
						const rid = ridOf(entry.refId ?? entry);
						if (analysis.refs.some((ref) => ridOf(ref) === rid)) continue;
						analysis.refs.splice(typeof entry.position === "number" ? entry.position : analysis.refs.length, 0, { rid });
					}
				}
				touch(analysis);
				return json(analysis);
			}
			if (method === "DELETE" && op === "metadata" && sub[2] === "parameters") {
				analysis.parameters = analysis.parameters.filter(
					(parameter) => (parameter.id as { id: string })?.id !== sub[3],
				);
				analysis.ungroupedParametersOrdering = analysis.ungroupedParametersOrdering.filter((id) => idOf(id) !== sub[3]);
				for (const group of analysis.parameterGroups as Array<{ parameters?: unknown[] }>)
					if (group.parameters) group.parameters = group.parameters.filter((id) => idOf(id) !== sub[3]);
				return json(touch(analysis));
			}
			if (method === "DELETE" && op === "refs") {
				analysis.refs = analysis.refs.filter(
					(r) =>
						(r as { id?: { rid?: string } })?.id?.rid !== sub[2] &&
						(r as { rid?: string })?.rid !== sub[2],
				);
				touch(analysis);
				return noContent();
			}
			return undefined;
		}

		if (segs[0] === "dashboard") {
			if (segs[1] === "overrides") return undefined;
			if (segs[1] === "export") {
				if (method === "GET" && segs[2] === "configuration" && segs[3]) {
					const stored = dashboardExports.get(segs[3]);
					if (!stored) return resourceNotFound(undefined, { configurationId: segs[3] });
					const { analysisRid, ...config } = stored;
					if (typeof analysisRid === "string") await assertAccess(analysisRid);
					return json(config);
				}
				if (method === "POST" && segs[2]) {
					if (!analyses.has(segs[2])) return resourceNotFound(undefined, { analysisRid: segs[2] });
					const b = (await body()) ?? {};
					const exportRid = `ri.contour.main.dashboard-export.${crypto.randomUUID()}`;
					const config = b.type
						? b
						: {
								type: "pdfV1",
								pdfV1: {
									orientation: b.orientation ?? "PORTRAIT",
									overrides: b.overrides ?? {
										boardStateOverrides: {},
										parameterMap: { parameters: {} },
									},
									timezone: b.timezone ?? "UTC",
								},
							};
					dashboardExports.set(exportRid, { ...config, analysisRid: segs[2] });
					return json(exportRid);
				}
				return undefined;
			}
			const rid = segs[1] ?? "";
			const analysis = analyses.get(rid);
			if (!analysis) return resourceNotFound(undefined, { analysisRid: rid });
			if (segs[2] === "overrides") {
				if (method === "POST" && segs.length === 3) {
					const overrides = await body();
					if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) return conjureErrorResponse("INVALID_ARGUMENT");
					const id = crypto.randomUUID();
					await kvSet("contour-dashboard-overrides", `${rid}:${id}`, overrides);
					return json(id);
				}
				if (method === "GET" && segs.length === 4) {
					const overrides = await kvGet<object>("contour-dashboard-overrides", `${rid}:${segs[3]}`);
					return overrides ? json(overrides) : resourceNotFound(undefined, { id: segs[3] });
				}
				return undefined;
			}
			const dashboard = dashboards.get(rid) ?? emptyDashboard();
			if (method === "GET" && segs[2] === "session" && segs.length === 4) {
				const currentNodes = analysis.refs.flatMap((r) => {
					const refRid = ridOf(r);
					const ref = getRef(refRid);
					if (!ref) return [];
					const headNode = ref.nodes.find((n) => n.id === ref.head.id);
					if (!headNode) return [];
					return [{
						refRid,
						nodeId: headNode.id,
						changeId: headNode.changeId,
					}];
				});
				return json({ dashboard, currentNodes });
			}
			if (method === "POST" && segs[2] === "session" && segs.length === 4) {
				await requireWrite(rid);
				const b = await body();
				const next = b?.dashboard ?? b;
				if (!next || typeof next !== "object" || Array.isArray(next))
					return conjureErrorResponse("INVALID_ARGUMENT");
				const lock = locks.get(rid);
				if (lock && lock.expiresAt > Date.now() && lock.sessionId !== segs[3])
					return json({ type: "locked", locked: {} });
				if (next.version !== undefined && next.version !== dashboard.version + 1)
					return json({ type: "versionMismatch", versionMismatch: {} });
				dashboards.set(rid, {
					...dashboard,
					...next,
					version: dashboard.version + 1,
				});
				return json(next.version === undefined
					? dashboards.get(rid)
					: { type: "updated", updated: {} });
			}
			if (method === "POST" && segs.length === 2) {
				const inputs = analysis.refs.flatMap(ref => {
					const linked = getRef(ridOf(ref));
					return linked ? linked.nodes.flatMap(node => {
						const datasetRid = sourceDatasetOf(node.boardState.startingSetDescription);
						return datasetRid ? [datasetRid] : [];
					}) : [];
				});
				const decisions = await Promise.all([rid, ...inputs].filter((input): input is string => typeof input === "string").map(input => authorize(input)));
				return json({ canExport: decisions.every(decision => decision.allowed) });
			}
			return undefined;
		}

		if (segs[0] === "mitigation" && segs[2] === "warning" && method === "GET") {
			const parent = analyses.get(segs[1]);
			if (!parent) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { parentRid: segs[1] } }, { status: 404 });
			const requestedRef = q.get("refRid");
			const refs = requestedRef
				? parent.refs.filter((entry) => ridOf(entry) === requestedRef)
				: parent.refs;
			if (requestedRef && !refs.length)
				return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { refRid: requestedRef } }, { status: 404 });
			const restricted = refs.flatMap((entry) => {
				const ref = getRef(ridOf(entry));
				const root = ref && chainTo(ref, ref.head.id)[0];
				const rid = sourceDatasetOf(root?.boardState.startingSetDescription);
				return rid && policyOf(rid) ? [ref?.name ?? rid] : [];
			});
			if (restricted.length) return json(`Row-level access policies affect ${restricted.join(", ")}.`);
			return json(policyOf(parent.id.rid) ? "Row-level access policies affect this analysis." : null);
		}

		if (segs[0] === "lock") {
			const rid = segs[1];
			const lock = locks.get(rid);
			const active = lock && lock.expiresAt > Date.now() ? lock : undefined;
			if (method === "POST" && segs[2] === "session") {
				if (active && active.sessionId !== segs[3])
					return json({
						status: "HELD_BY_USER",
						owner: active.owner,
						sessionId: active.sessionId,
						hasSubscriber: active.subscribedUntil > Date.now(),
					});
				const next = {
					owner: me.id,
					sessionId: segs[3],
					subscribedUntil: active?.subscribedUntil ?? 0,
					expiresAt: Date.now() + 30000,
				};
				locks.set(rid, next);
				return json({
					status: "HELD_BY_USER",
					owner: me.id,
					sessionId: next.sessionId,
					hasSubscriber: next.subscribedUntil > Date.now(),
				});
			}
			if (method !== "GET" || segs[2] !== "get-analysis-lock-status") return undefined;
			if (!active) return json({ type: "available", available: {} });
			if (ctx.url.searchParams.get("waitForLock") === "true")
				active.subscribedUntil = Date.now() + 30000;
			return json({ type: "held", held: { owner: active.owner } });
		}

		if (
			segs[0] === "user-history" ||
			segs[0] === "shares" ||
			(method === "POST" && (rest === "/search" || rest === "/aggregate-field"))
		) {
			const request = { ...ctx, path: `/compass/api${rest}` };
			const result =
				(await compass.handle(request)) ??
				(await compassExtras.handle(request));
			if (result) return result;
		}

		if (rest === "/searchTextHistory")
			return method === "POST" ? noContent() : json([]);

		return undefined;
	},
};

const svc: Service = {
	...routes,
	handle: async (request) => {
		const response = await routes.handle(request);
		if (request.method !== "GET" && response?.status !== 404) await save();
		return response;
	},
};

export default svc;

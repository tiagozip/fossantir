import { demoData, onDemoPurge } from "../lib/demo-data";
import { byRid, me, now, resources } from "../lib/store";
import { kvGet, kvSet, kvWriter, pg } from "../db";
import { isDeepStrictEqual } from "node:util";
import { assertAccess, authorize, governedRid, READ, WRITE } from "../lib/access";
import { can } from "../lib/authz";
import { refuseCrossSite } from "../lib/cross-site";
import { currentUser } from "../lib/current-user";
import { markingsHeldBy } from "../lib/markings-enforce";
import { userContentHeaders } from "../lib/user-content";
import { json, type Service } from "../router";

export type QuillDeltaOp = {
	insert: string;
	attributes?: Record<string, unknown>;
};

export type QuillDelta = {
	ops: QuillDeltaOp[];
};

export type ReportWidgetMetadata = {
	title: string;
	showTitle: boolean;
	description: { valueV2: QuillDelta };
	showDescription: boolean;
};

export type ReportWidgetType =
	| "TEXT"
	| "TABLE"
	| "MEDIA"
	| "RESOURCE"
	| "PAGE_BREAK"
	| "CONTOUR"
	| "FUSION"
	| "HUBBLE.SECTION"
	| (string & {});

export type TextWidgetState = {
	version: string;
	contentV2: QuillDelta;
	content?: string;
};

export type TableWidgetState = {
	version: string;
	numRows: number;
	numColumns: number;
	data: string[][];
};

export type MediaWidgetState = {
	version: string;
	sourceRid: string;
	mimeType: string;
};

export type ResourceWidgetState = {
	version: string;
	rid: string;
};

export type PageBreakWidgetState = {
	version: string;
};

export type ReportWidgetState =
	| TextWidgetState
	| TableWidgetState
	| MediaWidgetState
	| ResourceWidgetState
	| PageBreakWidgetState
	| Record<string, unknown>;

export type ReportWidget = {
	type: ReportWidgetType;
	metadata: ReportWidgetMetadata;
	parameters: string[];
	state: ReportWidgetState;
	widgetState: ReportWidgetState;
};

export type ReportRow = {
	widgetOrder: string[];
	height?: number;
	width?: string;
};

export type ReportLayout = {
	rowOrder: string[];
	rows: Record<string, ReportRow>;
};

export type ReportParameter = {
	id: string;
	displayName: string;
	type: string;
	allowMultipleValues: boolean;
	defaultValue?: unknown;
	defaultValues: unknown[];
	manualSuggestions: unknown[];
	lastLockEditorId?: string;
	locked?: boolean;
};

export type ReportPreferences = {
	autoRefreshEnabled: boolean;
	displayAsFullWidth: boolean;
	parametersBarStyle: string;
	showCreatorName: boolean;
	showNotifications: boolean;
	showOutline: boolean;
	viewAsCreator: boolean;
};

export type ReportState = {
	version: string;
	layout: ReportLayout;
	widgets: Record<string, ReportWidget>;
	parameters: Record<string, ReportParameter>;
	parameterOrder: string[];
	mergedParameters: Record<string, string>;
	metadata: {
		creatorUserId?: string;
	};
	preferences: ReportPreferences;
};

export type ReportSnapshot = {
	timestamp: string;
	state: ReportState;
};

export type OtOperation = {
	type: string;
	payload?: Record<string, unknown>;
	[key: string]: unknown;
};

export type AppliedOtOperation = {
	clientId: string;
	operation: {
		type: string;
		payload: Record<string, unknown>;
	};
	revisionId: number;
};

export type Report = {
	rid: string;
	title: string;
	description: string;
	parentRid: string;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	revisionId: number;
	state: ReportState;
	widgets: Record<string, ReportWidget>;
	operations: AppliedOtOperation[];
	snapshots: ReportSnapshot[];
	replacements: string[];
	primaryReplacement: string | null;
};

type AttachmentEntry = {
	rid: string;
	reportRid: string;
	filename: string;
	mediaType: string;
	sizeBytes: number;
	trashed: boolean;
	createdAt: string;
	createdBy?: string;
	bytes: Uint8Array;
};

type WidgetLockEntry = {
	userId: string;
	acquiredAt: string;
};

export const reports = new Map<string, Report>();
const attachments = new Map<string, AttachmentEntry>();
const attachmentOf = async (rid: string) => {
	const cached = attachments.get(rid);
	if (cached) return cached;
	const saved = await kvGet<Omit<AttachmentEntry, "bytes"> & { bytes: number[] }>("report-attachments", rid);
	if (!saved) return undefined;
	const entry = { ...saved, bytes: new Uint8Array(saved.bytes) };
	attachments.set(rid, entry);
	return entry;
};
const attachmentAllowed = async (entry: AttachmentEntry, operation: string) => {
	const user = currentUser();
	if (entry.reportRid && governedRid(entry.reportRid)) return (await authorize(entry.reportRid, operation)).allowed;
	if (user.isAdmin || !entry.createdBy || entry.createdBy === user.id) return true;
	if (operation !== READ) return false;
	for (const report of reports.values()) {
		if (!JSON.stringify(report.state).includes(entry.rid)) continue;
		if ((await authorize(report.rid, READ)).allowed) return true;
	}
	return false;
};
const saveAttachment = (entry: AttachmentEntry) =>
	kvSet("report-attachments", entry.rid, { ...entry, bytes: [...entry.bytes] });
const lockDuration = 30_000;
const loadLocks = async (rid: string) => {
	const saved = await kvGet<[string, WidgetLockEntry][]>("report-locks", rid);
	const cutoff = Date.now() - lockDuration;
	return new Map((saved ?? []).filter(([, entry]) => Date.parse(entry.acquiredAt) > cutoff));
};
const saveLocks = (rid: string, locks: Map<string, WidgetLockEntry>) =>
	kvSet("report-locks", rid, [...locks]);
const loadReplacements = async (rid: string) => {
	const report = reports.get(rid);
	if (!report) return undefined;
	const saved = await kvGet<Pick<Report, "replacements" | "primaryReplacement">>("report-replacements", rid);
	if (saved) Object.assign(report, saved);
	return report;
};
const saveReplacements = (report: Report) => kvSet("report-replacements", report.rid, {
	replacements: report.replacements,
	primaryReplacement: report.primaryReplacement,
});

const reportFrontendConfiguration = async () => {
	const stored = await kvGet<{ attachment?: Record<string, unknown>; enabledWidgetCreators?: string[] }>("report-configuration", "frontend");
	return {
		attachment: {
			maximumAttachmentSize: 15728640,
			prefixBlacklist: [],
			prefixWhitelist: ["image/", "video/"],
			uploadBufferSize: 1024,
			...stored?.attachment,
		},
		enabledWidgetCreators: stored?.enabledWidgetCreators ?? ["TEXT", "TABLE", "MEDIA", "RESOURCE", "PAGE_BREAK"],
	};
};

const prefix = "/foundry-report/api";
const homeFolderRid = "ri.compass.main.folder.home";
const projectsFolderRid = "ri.compass.main.folder.projects";

const clone = <T>(val: T): T => structuredClone(val);

const defaultWidgetMetadata = (
	title = "",
	descriptionText = "",
	showTitle = false,
	showDescription = false,
): ReportWidgetMetadata => ({
	title,
	showTitle,
	description: {
		valueV2: {
			ops: [{ insert: descriptionText }],
		},
	},
	showDescription,
});

const defaultPreferences = (): ReportPreferences => ({
	autoRefreshEnabled: true,
	displayAsFullWidth: false,
	parametersBarStyle: "TOOLBAR",
	showCreatorName: true,
	showNotifications: true,
	showOutline: true,
	viewAsCreator: false,
});

const createTextWidget = (
	ops: QuillDeltaOp[],
	metadata: ReportWidgetMetadata = defaultWidgetMetadata(),
): ReportWidget => {
	const widgetState: TextWidgetState = {
		version: "0.2.0",
		contentV2: { ops },
	};
	return {
		type: "TEXT",
		metadata,
		parameters: [],
		state: widgetState,
		widgetState: clone(widgetState),
	};
};

const createTableWidget = (
	data: string[][],
	metadata: ReportWidgetMetadata = defaultWidgetMetadata("Summary Table", "", true, false),
): ReportWidget => {
	const numRows = data.length;
	const numColumns = data[0]?.length ?? 0;
	const widgetState: TableWidgetState = {
		version: "0.1.0",
		numRows,
		numColumns,
		data,
	};
	return {
		type: "TABLE",
		metadata,
		parameters: [],
		state: widgetState,
		widgetState: clone(widgetState),
	};
};

const createResourceWidget = (
	rid: string,
	title = "Linked Resource",
): ReportWidget => {
	const widgetState: ResourceWidgetState = {
		version: "0.3.0",
		rid,
	};
	return {
		type: "RESOURCE",
		metadata: defaultWidgetMetadata(title, "", true, false),
		parameters: [],
		state: widgetState,
		widgetState: clone(widgetState),
	};
};

const createPageBreakWidget = (): ReportWidget => {
	const widgetState: PageBreakWidgetState = {
		version: "0.0.1",
	};
	return {
		type: "PAGE_BREAK",
		metadata: defaultWidgetMetadata(),
		parameters: [],
		state: widgetState,
		widgetState: clone(widgetState),
	};
};

const normalizeWidget = (raw: Record<string, unknown>): ReportWidget => {
	const type = typeof raw.type === "string" ? raw.type : "TEXT";
	const rawState =
		(raw.widgetState as ReportWidgetState | undefined) ??
		(raw.state as ReportWidgetState | undefined) ?? {
			version: "0.2.0",
			contentV2: { ops: [{ insert: "\n" }] },
		};
	const rawMeta = (raw.metadata as Record<string, unknown> | undefined) ?? {};
	const rawDesc = rawMeta.description;
	const description =
		typeof rawDesc === "string"
			? { valueV2: { ops: [{ insert: rawDesc }] } }
			: rawDesc && typeof rawDesc === "object" && "valueV2" in rawDesc
				? (rawDesc as { valueV2: QuillDelta })
				: { valueV2: { ops: [{ insert: "" }] } };
	const metadata: ReportWidgetMetadata = {
		title: typeof rawMeta.title === "string" ? rawMeta.title : "",
		showTitle: Boolean(rawMeta.showTitle),
		description,
		showDescription: Boolean(rawMeta.showDescription),
	};
	const parameters = Array.isArray(raw.parameters)
		? raw.parameters.filter((p): p is string => typeof p === "string")
		: [];
	return {
		type,
		metadata,
		parameters,
		state: clone(rawState),
		widgetState: clone(rawState),
	};
};

const normalizeReportState = (
	raw: Record<string, unknown> | undefined,
	creatorUserId = me.id,
): ReportState => {
	if (!raw) {
		const rowId = `ri.report.main.row.${crypto.randomUUID()}`;
		const widgetId = `ri.report.main.widget.${crypto.randomUUID()}`;
		const widget = createTextWidget([{ insert: "\n" }]);
		return {
			version: "0.3.0",
			layout: {
				rowOrder: [rowId],
				rows: {
					[rowId]: { widgetOrder: [widgetId] },
				},
			},
			widgets: { [widgetId]: widget },
			parameters: {},
			parameterOrder: [],
			mergedParameters: {},
			metadata: { creatorUserId },
			preferences: defaultPreferences(),
		};
	}

	const rawWidgets =
		raw.widgets && typeof raw.widgets === "object" && !Array.isArray(raw.widgets)
			? (raw.widgets as Record<string, Record<string, unknown>>)
			: {};
	const widgets: Record<string, ReportWidget> = {};
	for (const [wid, w] of Object.entries(rawWidgets)) {
		if (w && typeof w === "object") {
			widgets[wid] = normalizeWidget(w);
		}
	}

	const rawLayout =
		raw.layout && typeof raw.layout === "object"
			? (raw.layout as Record<string, unknown>)
			: {};
	const rawRows =
		rawLayout.rows && typeof rawLayout.rows === "object"
			? (rawLayout.rows as Record<string, Record<string, unknown>>)
			: {};
	const rows: Record<string, ReportRow> = {};
	for (const [rid, r] of Object.entries(rawRows)) {
		if (r && typeof r === "object") {
			rows[rid] = {
				widgetOrder: Array.isArray(r.widgetOrder)
					? r.widgetOrder.filter((id): id is string => typeof id === "string")
					: [],
				...(typeof r.height === "number" ? { height: r.height } : {}),
				...(typeof r.width === "string" ? { width: r.width } : {}),
			};
		}
	}
	const rowOrder = Array.isArray(rawLayout.rowOrder)
		? rawLayout.rowOrder.filter((id): id is string => typeof id === "string" && id in rows)
		: Object.keys(rows);

	const rawParameters =
		raw.parameters && typeof raw.parameters === "object"
			? (raw.parameters as Record<string, ReportParameter>)
			: {};
	const parameterOrder = Array.isArray(raw.parameterOrder)
		? raw.parameterOrder.filter((id): id is string => typeof id === "string")
		: Object.keys(rawParameters);
	const mergedParameters =
		raw.mergedParameters && typeof raw.mergedParameters === "object"
			? (raw.mergedParameters as Record<string, string>)
			: {};
	const rawMetadata =
		raw.metadata && typeof raw.metadata === "object"
			? (raw.metadata as { creatorUserId?: string })
			: { creatorUserId };
	const rawPrefs =
		raw.preferences && typeof raw.preferences === "object"
			? (raw.preferences as Partial<ReportPreferences>)
			: {};

	return {
		version: typeof raw.version === "string" ? raw.version : "0.3.0",
		layout: { rowOrder, rows },
		widgets,
		parameters: clone(rawParameters),
		parameterOrder,
		mergedParameters: clone(mergedParameters),
		metadata: {
			creatorUserId: rawMetadata.creatorUserId ?? creatorUserId,
		},
		preferences: {
			...defaultPreferences(),
			...rawPrefs,
		},
	};
};

const syncCompassResource = (report: Report) => {
	const existing = byRid(report.rid);
	if (existing) {
		existing.name = report.title;
		existing.description = report.description;
		existing.updatedAt = report.updatedAt;
		return;
	}
	const parent = byRid(report.parentRid)
		? report.parentRid
		: byRid(homeFolderRid)
			? homeFolderRid
			: projectsFolderRid;
	resources.push({
		rid: report.rid,
		name: report.title,
		type: "report",
		parent,
		description: report.description,
		createdBy: report.createdBy,
		createdAt: report.createdAt,
		updatedAt: report.updatedAt,
	});
};

const registerReport = (
	rid: string,
	title: string,
	description: string,
	parentRid: string,
	state: ReportState,
	timestamp = now(),
): Report => {
	const normalized = normalizeReportState(
		{ ...state, metadata: { ...state.metadata, creatorUserId: me.id } },
		me.id,
	);
	const report: Report = {
		rid,
		title,
		description,
		parentRid,
		createdBy: me.id,
		createdAt: timestamp,
		updatedAt: timestamp,
		revisionId: 1,
		state: normalized,
		widgets: normalized.widgets,
		operations: [],
		snapshots: [{ timestamp, state: clone(normalized) }],
		replacements: [],
		primaryReplacement: null,
	};
	reports.set(rid, report);
	syncCompassResource(report);
	return report;
};

const seedReports = () => {
	const r1Rid = "ri.report.main.report.00000000-0000-4000-8000-000000000001";
	const r1Row1 = "ri.report.main.row.00000000-0000-4000-8000-000000000101";
	const r1Row2 = "ri.report.main.row.00000000-0000-4000-8000-000000000102";
	const r1Row3 = "ri.report.main.row.00000000-0000-4000-8000-000000000103";
	const r1Widget1 = "ri.report.main.widget.00000000-0000-4000-8000-000000000201";
	const r1Widget2 = "ri.report.main.widget.00000000-0000-4000-8000-000000000202";
	const r1Widget3 = "ri.report.main.widget.00000000-0000-4000-8000-000000000203";

	const r1Widgets: Record<string, ReportWidget> = {
		[r1Widget1]: createTextWidget(
			[
				{ insert: "Operations & Orders Executive Summary" },
				{ insert: "\n", attributes: { header: 1 } },
				{
					insert:
						"This report tracks customer order throughput, regional fulfillment metrics, and pipeline health across canonical datasets.\n",
				},
			],
			defaultWidgetMetadata("Executive Overview", "Quarterly operational summary", true, false),
		),
		[r1Widget2]: createTableWidget(
			[
				["Region", "Orders Processed", "Fulfillment Rate", "Status"],
				["North America", "1,420", "99.2%", "Healthy"],
				["Europe", "980", "98.7%", "Healthy"],
				["Asia-Pacific", "640", "97.9%", "Monitoring"],
			],
			defaultWidgetMetadata("Regional Fulfillment Breakdown", "Aggregated metrics by region", true, true),
		),
		[r1Widget3]: createResourceWidget(
			"ri.foundry.main.dataset.orders",
			"Canonical Orders Dataset",
		),
	};

	const r1State: ReportState = {
		version: "0.3.0",
		layout: {
			rowOrder: [r1Row1, r1Row2, r1Row3],
			rows: {
				[r1Row1]: { widgetOrder: [r1Widget1], width: "NARROW" },
				[r1Row2]: { widgetOrder: [r1Widget2], width: "MEDIUM" },
				[r1Row3]: { widgetOrder: [r1Widget3], width: "MEDIUM", height: 80 },
			},
		},
		widgets: r1Widgets,
		parameters: {
			"param-region": {
				id: "param-region",
				displayName: "Region Filter",
				type: "STRING",
				allowMultipleValues: false,
				defaultValue: "North America",
				defaultValues: ["North America"],
				manualSuggestions: ["North America", "Europe", "Asia-Pacific"],
			},
		},
		parameterOrder: ["param-region"],
		mergedParameters: {},
		metadata: { creatorUserId: me.id },
		preferences: defaultPreferences(),
	};

	registerReport(
		r1Rid,
		"Operations & Orders Report",
		"Executive summary of customer orders, fulfillment rates, and canonical datasets.",
		homeFolderRid,
		r1State,
		"2026-03-01T10:00:00.000Z",
	);

	const r2Rid = "ri.report.main.report.00000000-0000-4000-8000-000000000002";
	const r2Row1 = "ri.report.main.row.00000000-0000-4000-8000-000000000104";
	const r2Row2 = "ri.report.main.row.00000000-0000-4000-8000-000000000105";
	const r2Row3 = "ri.report.main.row.00000000-0000-4000-8000-000000000106";
	const r2Widget1 = "ri.report.main.widget.00000000-0000-4000-8000-000000000204";
	const r2Widget2 = "ri.report.main.widget.00000000-0000-4000-8000-000000000205";
	const r2Widget3 = "ri.report.main.widget.00000000-0000-4000-8000-000000000206";

	const r2Widgets: Record<string, ReportWidget> = {
		[r2Widget1]: createTextWidget(
			[
				{ insert: "Data Quality & Pipeline Audit" },
				{ insert: "\n", attributes: { header: 1 } },
				{
					insert:
						"Automated health checks and schema validation status for production pipelines.\n",
				},
			],
			defaultWidgetMetadata("Pipeline Audit Notes", "", false, false),
		),
		[r2Widget2]: createPageBreakWidget(),
		[r2Widget3]: createTableWidget(
			[
				["Dataset", "Freshness SLA", "Last Build"],
				["customers", "< 6h", "PASSED"],
				["orders", "< 1h", "PASSED"],
				["line_items", "< 1h", "PASSED"],
			],
			defaultWidgetMetadata("Dataset SLA Status", "", true, false),
		),
	};

	const r2State: ReportState = {
		version: "0.3.0",
		layout: {
			rowOrder: [r2Row1, r2Row2, r2Row3],
			rows: {
				[r2Row1]: { widgetOrder: [r2Widget1], width: "NARROW" },
				[r2Row2]: { widgetOrder: [r2Widget2], width: "NARROW" },
				[r2Row3]: { widgetOrder: [r2Widget3], width: "MEDIUM" },
			},
		},
		widgets: r2Widgets,
		parameters: {},
		parameterOrder: [],
		mergedParameters: {},
		metadata: { creatorUserId: me.id },
		preferences: defaultPreferences(),
	};

	registerReport(
		r2Rid,
		"Data Quality & Pipeline Audit",
		"Audit report covering dataset build SLAs and pipeline health checks.",
		homeFolderRid,
		r2State,
		"2026-03-02T14:30:00.000Z",
	);
};

const savedReports = await kvGet<Report[]>("report", "reports");
if (savedReports) {
	for (const report of savedReports) {
		report.widgets = report.state.widgets;
		reports.set(report.rid, report);
		syncCompassResource(report);
	}
} else {
	if (demoData()) seedReports();
	await kvSet("report", "reports", [...reports.values()]);
}
const saveReports = kvWriter("report", "reports", () => [...reports.values()]);
const defaultServiceInfo = { type: "report", version: "1.0.0" };
const readServiceInfo = async () =>
	(await kvGet<typeof defaultServiceInfo>("report", "service-info")) ?? defaultServiceInfo;

const applyOtOperationToState = (state: ReportState, op: OtOperation) => {
	const type = op.type;
	const payload =
		op.payload && typeof op.payload === "object"
			? (op.payload as Record<string, unknown>)
			: (op as Record<string, unknown>);

	if (type === "REPORT/MOVE_WIDGET/V0") {
		const widgetId = typeof payload.widgetId === "string" ? payload.widgetId : "";
		if (!widgetId) return;
		const fromRowInfo = payload.fromRowInfo as
			| { rowId: string; rowIndex: number; rowLength: number }
			| undefined;
		const toRowInfo = payload.toRowInfo as
			| { rowId: string; rowIndex: number; rowLength: number }
			| undefined;
		const fromColumn = typeof payload.fromColumn === "number" ? payload.fromColumn : 0;
		const toColumn = typeof payload.toColumn === "number" ? payload.toColumn : 0;

		if (!fromRowInfo && toRowInfo) {
			const widget = normalizeWidget({
				type: payload.widgetType,
				metadata: payload.widgetMetadata,
				parameters: payload.widgetParameters,
				widgetState: payload.widgetState,
			});
			state.widgets[widgetId] = widget;
			const existingRow = state.layout.rows[toRowInfo.rowId];
			if (existingRow) {
				existingRow.widgetOrder.splice(toColumn, 0, widgetId);
			} else {
				state.layout.rows[toRowInfo.rowId] = { widgetOrder: [widgetId] };
				const insertIdx = Math.min(
					Math.max(0, toRowInfo.rowIndex ?? state.layout.rowOrder.length),
					state.layout.rowOrder.length,
				);
				state.layout.rowOrder.splice(insertIdx, 0, toRowInfo.rowId);
			}
			return;
		}

		if (fromRowInfo && !toRowInfo) {
			const removedWidget = state.widgets[widgetId];
			delete state.widgets[widgetId];
			const fromRow = state.layout.rows[fromRowInfo.rowId];
			if (fromRow) {
				fromRow.widgetOrder = fromRow.widgetOrder.filter((id) => id !== widgetId);
				if (fromRow.widgetOrder.length === 0) {
					delete state.layout.rows[fromRowInfo.rowId];
					state.layout.rowOrder = state.layout.rowOrder.filter(
						(id) => id !== fromRowInfo.rowId,
					);
				}
			}
			if (removedWidget) {
				for (const paramId of removedWidget.parameters) {
					delete state.parameters[paramId];
					delete state.mergedParameters[paramId];
				}
				state.parameterOrder = state.parameterOrder.filter(
					(id) => !removedWidget.parameters.includes(id),
				);
			}
			return;
		}

		if (fromRowInfo && toRowInfo) {
			const fromRow = state.layout.rows[fromRowInfo.rowId];
			if (fromRow) {
				const idx = fromRow.widgetOrder.indexOf(widgetId);
				if (idx !== -1) fromRow.widgetOrder.splice(idx, 1);
				else fromRow.widgetOrder.splice(fromColumn, 1);
				if (fromRow.widgetOrder.length === 0 && fromRowInfo.rowId !== toRowInfo.rowId) {
					delete state.layout.rows[fromRowInfo.rowId];
					state.layout.rowOrder = state.layout.rowOrder.filter(
						(id) => id !== fromRowInfo.rowId,
					);
				}
			}
			const toRow = state.layout.rows[toRowInfo.rowId];
			if (toRow) {
				toRow.widgetOrder.splice(toColumn, 0, widgetId);
			} else {
				state.layout.rows[toRowInfo.rowId] = { widgetOrder: [widgetId] };
				const insertIdx = Math.min(
					Math.max(0, toRowInfo.rowIndex ?? state.layout.rowOrder.length),
					state.layout.rowOrder.length,
				);
				state.layout.rowOrder.splice(insertIdx, 0, toRowInfo.rowId);
			}
			return;
		}
	}

	if (type === "REPORT/EDIT_ROW_HEIGHT/V0") {
		const rowId = typeof payload.rowId === "string" ? payload.rowId : "";
		const rowHeight =
			typeof payload.rowHeight === "number"
				? payload.rowHeight
				: typeof payload.height === "number"
					? payload.height
					: undefined;
		if (rowId && state.layout.rows[rowId] && rowHeight !== undefined) {
			state.layout.rows[rowId].height = rowHeight;
		}
		return;
	}

	if (type === "REPORT/EDIT_ROW_WIDTH/V0") {
		const rowId = typeof payload.rowId === "string" ? payload.rowId : "";
		const rowWidth =
			typeof payload.rowWidth === "string"
				? payload.rowWidth
				: typeof payload.width === "string"
					? payload.width
					: undefined;
		if (rowId && state.layout.rows[rowId] && rowWidth !== undefined) {
			state.layout.rows[rowId].width = rowWidth;
		}
		return;
	}

	if (type === "REPORT/EDIT_WIDGET_METADATA/V0") {
		const widgetId = typeof payload.widgetId === "string" ? payload.widgetId : "";
		const newMetadata = payload.newMetadata as Record<string, unknown> | undefined;
		const widget = state.widgets[widgetId];
		if (widget && newMetadata) {
			const normalized = normalizeWidget({
				...widget,
				metadata: { ...widget.metadata, ...newMetadata },
			});
			widget.metadata = normalized.metadata;
		}
		return;
	}

	if (type === "REPORT/UPDATE_WIDGET_STATE/V0") {
		const widgetId = typeof payload.widgetId === "string" ? payload.widgetId : "";
		const widget = state.widgets[widgetId];
		if (widget) {
			const nextState = (payload.newState ?? payload.widgetState) as
				| ReportWidgetState
				| undefined;
			if (nextState !== undefined) {
				widget.state = clone(nextState);
				widget.widgetState = clone(nextState);
			}
			if (Array.isArray(payload.newParameters)) {
				widget.parameters = payload.newParameters.filter(
					(p): p is string => typeof p === "string",
				);
			}
		}
		return;
	}

	if (type === "REPORT/EDIT_REPORT_PREFERENCES/V0") {
		const prefs = payload.newReportPreferences as Partial<ReportPreferences> | undefined;
		if (prefs && typeof prefs === "object") {
			state.preferences = { ...state.preferences, ...prefs };
		}
		return;
	}

	if (type === "REPORT/EDIT_REPORT_METADATA/V0") {
		const meta = payload.newReportMetadata as { creatorUserId?: string } | undefined;
		if (meta && typeof meta === "object") {
			state.metadata = { ...state.metadata, ...meta };
		}
		return;
	}

	if (type === "REPORT/EDIT_REPORT_PARAMETER_ORDER/V0") {
		const id = typeof payload.id === "string" ? payload.id : "";
		const index = typeof payload.index === "number" ? payload.index : 0;
		const editType = typeof payload.type === "string" ? payload.type : "";
		if (!id) return;
		if (editType === "INSERT_PARAMETER") {
			state.parameterOrder = state.parameterOrder.filter((p) => p !== id);
			state.parameterOrder.splice(index, 0, id);
		} else if (editType === "MOVE_PARAMETER") {
			state.parameterOrder = state.parameterOrder.filter((p) => p !== id);
			state.parameterOrder.splice(index, 0, id);
		} else if (editType === "REMOVE_PARAMETER") {
			state.parameterOrder = state.parameterOrder.filter((p) => p !== id);
		}
		return;
	}

	if (type === "REPORT/UPDATE_PARAMETER/V0") {
		const parameter = payload.parameter as ReportParameter | undefined;
		const parameterId =
			typeof payload.parameterId === "string"
				? payload.parameterId
				: parameter?.id;
		if (parameterId && parameter) {
			state.parameters[parameterId] = clone(parameter);
			if (!state.parameterOrder.includes(parameterId)) {
				state.parameterOrder.push(parameterId);
			}
		}
		return;
	}

	if (type === "REPORT/LINK_PARAMETER/V0") {
		const linked =
			typeof payload.linkedParameterId === "string" ? payload.linkedParameterId : "";
		const master =
			typeof payload.masterParameterId === "string" ? payload.masterParameterId : "";
		if (linked && master) {
			state.mergedParameters[linked] = master;
			state.parameterOrder = state.parameterOrder.filter((p) => p !== linked);
		}
		return;
	}

	if (type === "REPORT/UNLINK_PARAMETER/V0") {
		const unlinked =
			typeof payload.unlinkedParameterId === "string"
				? payload.unlinkedParameterId
				: "";
		if (unlinked) {
			delete state.mergedParameters[unlinked];
			if (!state.parameterOrder.includes(unlinked)) {
				state.parameterOrder.push(unlinked);
			}
		}
	}
};

const touchReport = (report: Report) => {
	let ts = now();
	const lastTs = report.snapshots.at(-1)?.timestamp;
	if (lastTs && ts <= lastTs) {
		ts = new Date(Date.parse(lastTs) + 1).toISOString();
	}
	report.updatedAt = ts;
	report.widgets = report.state.widgets;
	report.snapshots.push({
		timestamp: ts,
		state: clone(report.state),
	});
	syncCompassResource(report);
};

const notFound = (reportRid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { reportRid },
		},
		{ status: 404 },
	);

const widgetNotFound = (reportRid: string, widgetRid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { reportRid, widgetRid },
		},
		{ status: 404 },
	);

const invalid = (name: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "Default:InvalidArgument",
			errorInstanceId: crypto.randomUUID(),
			parameters: { argument: name },
		},
		{ status: 400 },
	);

const parseStringField = (
	payload: unknown,
	keys: string[],
	fallback = "",
): string => {
	if (typeof payload === "string") return payload;
	if (payload && typeof payload === "object") {
		const rec = payload as Record<string, unknown>;
		for (const k of keys) {
			if (typeof rec[k] === "string") return rec[k] as string;
		}
	}
	return fallback;
};

const ridTaken = (rid: string) =>
	reports.has(rid) || Boolean(byRid(rid)) || Boolean(governedRid(rid));

const conflict = (rid: string) =>
	json({ errorCode: "CONFLICT", errorName: "Default:Conflict", errorInstanceId: crypto.randomUUID(), parameters: { reportRid: rid } }, { status: 409 });

const enclosingFolder = (rid: string) => {
	const seen = new Set<string>();
	let at = byRid(rid);
	while (at && !at.type.startsWith("compass-") && at.parent && !seen.has(at.rid)) {
		seen.add(at.rid);
		at = byRid(at.parent);
	}
	return at?.rid ?? rid;
};

const handleCreateReport = async (
	payload: Record<string, unknown>,
	isAutosaved = false,
	markings: string[] = [],
) => {
	const rid =
		typeof payload.rid === "string" && payload.rid.startsWith("ri.report.")
			? payload.rid
			: `ri.report.main.report.${crypto.randomUUID()}`;
	if (ridTaken(rid)) return conflict(rid);
	const title =
		parseStringField(payload, ["title", "name", "reportTitle"]) ||
		(isAutosaved ? "Untitled report" : "New Report");
	const description = parseStringField(payload, [
		"description",
		"reportDescription",
	]);
	const parentRid = enclosingFolder(
		parseStringField(payload, ["parentRid", "folderRid", "parent", "parentFolderId", "contextRid"]) ||
			homeFolderRid,
	);
	await assertAccess(parentRid, WRITE);
	if (markings.length) {
		const held = new Set((await markingsHeldBy(me.id)).map((marking) => marking.id));
		if (!markings.every((id) => held.has(id))) return invalid("markings");
	}
	const rawState =
		payload.reportState && typeof payload.reportState === "object"
			? (payload.reportState as Record<string, unknown>)
			: payload.state && typeof payload.state === "object"
				? (payload.state as Record<string, unknown>)
				: undefined;
	const state = normalizeReportState(rawState, me.id);
	const report = registerReport(rid, title, description, parentRid, state);
	const resource = byRid(rid);
	if (resource && markings.length) resource.markings = [...new Set(markings)];
	return json({
		rid: report.rid,
		reportRid: report.rid,
		id: report.rid,
		title: report.title,
		description: report.description,
		parentRid: report.parentRid,
		createdBy: report.createdBy,
		createdAt: report.createdAt,
		updatedAt: report.updatedAt,
		reportState: report.state,
	});
};

const addWidgetToReport = (
	report: Report,
	payload: Record<string, unknown>,
) => {
	const widgetId =
		typeof payload.widgetId === "string" && payload.widgetId.length > 0
			? payload.widgetId
			: typeof payload.widgetRid === "string" && payload.widgetRid.length > 0
				? payload.widgetRid
				: `ri.report.main.widget.${crypto.randomUUID()}`;
	const rowId =
		typeof payload.rowId === "string" && payload.rowId.length > 0
			? payload.rowId
			: `ri.report.main.row.${crypto.randomUUID()}`;
	const rawWidget =
		payload.widget && typeof payload.widget === "object"
			? (payload.widget as Record<string, unknown>)
			: payload;
	const widgetType =
		typeof rawWidget.widgetType === "string"
			? rawWidget.widgetType
			: typeof rawWidget.type === "string"
				? rawWidget.type
				: "TEXT";
	const widgetState =
		(rawWidget.widgetState as ReportWidgetState | undefined) ??
		(rawWidget.state as ReportWidgetState | undefined) ?? {
			version: "0.2.0",
			contentV2: { ops: [{ insert: "\n" }] },
		};
	const widget = normalizeWidget({
		type: widgetType,
		metadata: rawWidget.metadata ?? {
			title: typeof payload.title === "string" ? payload.title : "",
			showTitle: typeof payload.title === "string" && payload.title.length > 0,
			description: { valueV2: { ops: [{ insert: "" }] } },
			showDescription: false,
		},
		parameters: rawWidget.parameters ?? [],
		widgetState,
	});

	report.state.widgets[widgetId] = widget;
	if (report.state.layout.rows[rowId]) {
		report.state.layout.rows[rowId].widgetOrder.push(widgetId);
	} else {
		report.state.layout.rows[rowId] = { widgetOrder: [widgetId], width: "MEDIUM" };
		report.state.layout.rowOrder.push(rowId);
	}
	report.revisionId += 1;
	touchReport(report);
	return {
		widgetId,
		widgetRid: widgetId,
		rowId,
		widget,
		widgetType: widget.type,
		widgetState: widget.widgetState,
		metadata: widget.metadata,
		parameters: widget.parameters,
	};
};

const svc: Service = {
	name: "report",
	prefix,
	handle: async ({ path, method, body, url, req }) => {
		const rest = path.slice(prefix.length);

		if (method === "GET" && rest === "/service/v0/type") {
			return json({ type: (await readServiceInfo()).type });
		}

		if (method === "GET" && rest === "/service/v0/version") {
			return json({ version: (await readServiceInfo()).version });
		}

		if (method === "GET" && rest === "/service/v0/generate-client-id") {
			const refused = refuseCrossSite(req);
			if (refused) return refused;
			const clientId = crypto.randomUUID();
			await kvSet("report-clients", clientId, { userId: me.id, createdAt: now() });
			return json({ clientId });
		}

		if (
			method === "POST" &&
			(rest === "/service/v0/create" || rest === "/service/v1/create")
		) {
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			return handleCreateReport(payload, false, url.searchParams.getAll("markings").filter(Boolean));
		}

		if (
			method === "POST" &&
			(rest === "/service/v0/create-autosaved" ||
				rest === "/service/v1/create-autosaved")
		) {
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			return handleCreateReport(payload, true);
		}

		if (method === "GET" && rest === "/service/v1/list") {
			return json([...reports.values()]);
		}

		const hasCreatorMatch = rest.match(/^\/service\/v0\/([^/]+)\/has-creator$/);
		if (method === "GET" && hasCreatorMatch) {
			const rid = decodeURIComponent(hasCreatorMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			return json(Boolean(report.state.metadata?.creatorUserId));
		}

		const editTitleMatch = rest.match(/^\/service\/v0\/([^/]+)\/edit\/title$/);
		if (method === "POST" && editTitleMatch) {
			const rid = decodeURIComponent(editTitleMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const payload = await body();
			const title = parseStringField(
				payload,
				["title", "newTitle", "name", "value"],
				report.title,
			);
			report.title = title;
			report.revisionId += 1;
			touchReport(report);
			return json({ rid: report.rid, title: report.title, updatedAt: report.updatedAt });
		}

		const editDescMatch = rest.match(
			/^\/service\/v0\/([^/]+)\/edit\/description$/,
		);
		if (method === "POST" && editDescMatch) {
			const rid = decodeURIComponent(editDescMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const payload = await body();
			const description = parseStringField(
				payload,
				["description", "newDescription", "value"],
				report.description,
			);
			report.description = description;
			report.revisionId += 1;
			touchReport(report);
			return json({
				rid: report.rid,
				description: report.description,
				updatedAt: report.updatedAt,
			});
		}

		const editWidgetTitleMatch = rest.match(
			/^\/service\/v0\/([^/]+)\/edit\/widget\/([^/]+)\/title$/,
		);
		if (method === "POST" && editWidgetTitleMatch) {
			const rid = decodeURIComponent(editWidgetTitleMatch[1]);
			const widgetId = decodeURIComponent(editWidgetTitleMatch[2]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const widget = report.state.widgets[widgetId];
			if (!widget) return widgetNotFound(rid, widgetId);
			const payload = await body();
			const title = parseStringField(
				payload,
				["title", "newTitle", "value"],
				widget.metadata.title,
			);
			widget.metadata.title = title;
			widget.metadata.showTitle = title.length > 0;
			report.revisionId += 1;
			touchReport(report);
			return json({ widgetId, metadata: widget.metadata });
		}

		const editWidgetDescMatch = rest.match(
			/^\/service\/v0\/([^/]+)\/edit\/widget\/([^/]+)\/description$/,
		);
		if (method === "POST" && editWidgetDescMatch) {
			const rid = decodeURIComponent(editWidgetDescMatch[1]);
			const widgetId = decodeURIComponent(editWidgetDescMatch[2]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const widget = report.state.widgets[widgetId];
			if (!widget) return widgetNotFound(rid, widgetId);
			const payload = await body();
			if (
				payload &&
				typeof payload === "object" &&
				"valueV2" in (payload as Record<string, unknown>)
			) {
				widget.metadata.description = payload as { valueV2: QuillDelta };
			} else {
				const descText = parseStringField(payload, [
					"description",
					"newDescription",
					"value",
				]);
				widget.metadata.description = {
					valueV2: { ops: [{ insert: descText }] },
				};
			}
			widget.metadata.showDescription = true;
			report.revisionId += 1;
			touchReport(report);
			return json({ widgetId, metadata: widget.metadata });
		}

		const deleteWidgetMatch = rest.match(
			/^\/service\/v0\/([^/]+)\/widget\/([^/]+)$/,
		);
		if (method === "DELETE" && deleteWidgetMatch) {
			const rid = decodeURIComponent(deleteWidgetMatch[1]);
			const widgetId = decodeURIComponent(deleteWidgetMatch[2]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			if (!report.state.widgets[widgetId]) return widgetNotFound(rid, widgetId);
			delete report.state.widgets[widgetId];
			for (const [rowId, row] of Object.entries(report.state.layout.rows)) {
				row.widgetOrder = row.widgetOrder.filter((id) => id !== widgetId);
				if (row.widgetOrder.length === 0) {
					delete report.state.layout.rows[rowId];
					report.state.layout.rowOrder = report.state.layout.rowOrder.filter(
						(id) => id !== rowId,
					);
				}
			}
			report.revisionId += 1;
			touchReport(report);
			return json({ deleted: true, widgetId });
		}

		const deleteReportMatch = rest.match(/^\/service\/v0\/([^/]+)$/);
		if (method === "DELETE" && deleteReportMatch) {
			const rid = decodeURIComponent(deleteReportMatch[1]);
			if (!reports.has(rid)) return notFound(rid);
			reports.delete(rid);
			const idx = resources.findIndex((r) => r.rid === rid);
			if (idx !== -1) resources.splice(idx, 1);
			return json({ deleted: true, rid });
		}

		const addWidgetMatch = rest.match(/^\/service\/v1\/([^/]+)\/add$/);
		if (method === "POST" && addWidgetMatch) {
			const rid = decodeURIComponent(addWidgetMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			return json(addWidgetToReport(report, payload));
		}

		const duplicateReportMatch = rest.match(
			/^\/service\/v1\/([^/]+)\/duplicate$/,
		);
		if (method === "POST" && duplicateReportMatch) {
			const rid = decodeURIComponent(duplicateReportMatch[1]);
			const source = reports.get(rid);
			if (!source) return notFound(rid);
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			const newRid =
				typeof payload.newReportRid === "string" && payload.newReportRid.startsWith("ri.report.")
					? payload.newReportRid
					: `ri.report.main.report.${crypto.randomUUID()}`;
			if (ridTaken(newRid)) return conflict(newRid);
			const title =
				parseStringField(payload, ["title", "name", "newReportName"]) ||
				`Copy of ${source.title}`;
			const parentRid =
				parseStringField(payload, ["parentFolderId", "parentRid", "folderRid"]) || source.parentRid;
			await assertAccess(parentRid, WRITE);
			const duplicated = registerReport(
				newRid,
				title,
				source.description,
				parentRid,
				clone(source.state),
			);
			return json({
				rid: duplicated.rid,
				reportRid: duplicated.rid,
				title: duplicated.title,
				description: duplicated.description,
				parentRid: duplicated.parentRid,
				reportState: duplicated.state,
			});
		}

		const duplicateWidgetMatch = rest.match(
			/^\/service\/v1\/([^/]+)\/duplicate\/widget\/([^/]+)$/,
		);
		if (method === "GET" && duplicateWidgetMatch) {
			const rid = decodeURIComponent(duplicateWidgetMatch[1]);
			const widgetId = decodeURIComponent(duplicateWidgetMatch[2]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const sourceWidget = report.state.widgets[widgetId];
			if (!sourceWidget) return widgetNotFound(rid, widgetId);
			const newWidgetId = `ri.report.main.widget.${crypto.randomUUID()}`;
			const clonedWidget = clone(sourceWidget);
			return json({
				duplicatedWidget: clonedWidget,
				widgetId: newWidgetId,
				widgetRid: newWidgetId,
				widgetType: clonedWidget.type,
				type: clonedWidget.type,
				widgetState: clonedWidget.widgetState,
				state: clonedWidget.state,
				metadata: clonedWidget.metadata,
				parameters: clonedWidget.parameters,
			});
		}

		const updatedWidgetStateMatch = rest.match(
			/^\/service\/v1\/([^/]+)\/widget\/([^/]+)\/get-updated-widget-state$/,
		);
		if (method === "POST" && updatedWidgetStateMatch) {
			const rid = decodeURIComponent(updatedWidgetStateMatch[1]);
			const widgetId = decodeURIComponent(updatedWidgetStateMatch[2]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const existingWidget = report.state.widgets[widgetId];
			if (!existingWidget) return widgetNotFound(rid, widgetId);
			return json(existingWidget.widgetState);
		}

		const widgetUpdateStatusMatch = rest.match(
			/^\/service\/(?:v1|v2)\/([^/]+)\/widget\/([^/]+)\/update-status$/,
		);
		if (method === "POST" && widgetUpdateStatusMatch) {
			const rid = decodeURIComponent(widgetUpdateStatusMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const widgetId = decodeURIComponent(widgetUpdateStatusMatch[2]);
			const widget = report.state.widgets[widgetId];
			if (!widget) return json({ updateStatus: "DELETED" });
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			const current = payload.widgetState;
			const changed = current !== undefined && !isDeepStrictEqual(current, widget.widgetState);
			return json({ updateStatus: changed ? "OUTDATED_LOGIC" : "CURRENT" });
		}

		const updateReportMatch = rest.match(/^\/service\/v1\/([^/]+)\/update$/);
		if (method === "POST" && updateReportMatch) {
			const rid = decodeURIComponent(updateReportMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			if (typeof payload.title === "string") report.title = payload.title;
			if (typeof payload.description === "string")
				report.description = payload.description;
			if (payload.reportState && typeof payload.reportState === "object") {
				report.state = normalizeReportState(
					payload.reportState as Record<string, unknown>,
					report.createdBy,
				);
			} else if (payload.state && typeof payload.state === "object") {
				report.state = normalizeReportState(
					payload.state as Record<string, unknown>,
					report.createdBy,
				);
			}
			report.revisionId += 1;
			touchReport(report);
			return json({
				rid: report.rid,
				title: report.title,
				description: report.description,
				updatedAt: report.updatedAt,
				reportState: report.state,
			});
		}

		const checkAccessMatch = rest.match(/^\/service\/v1\/([^/]+)\/access$/);
		if (method === "GET" && checkAccessMatch) {
			const rid = decodeURIComponent(checkAccessMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			await assertAccess(rid, READ);
			const canEdit = (await authorize(rid, WRITE)).allowed;
			return json({
				hasAccess: true,
				canEdit,
				canView: true,
				canRead: true,
				canShare: await can(me.id, rid, "compass:share-resource"),
				canShareLink: await can(me.id, rid, "compass:share-link"),
				canExportReport: await can(me.id, rid, "report:export"),
				canUploadAttachment: canEdit,
				canUpgradeExportPermission: false,
			});
		}

		const exportUpgradeMatch = rest.match(
			/^\/service\/v1\/([^/]+)\/exportUpgrade$/,
		);
		if (method === "GET" && exportUpgradeMatch) {
			const rid = decodeURIComponent(exportUpgradeMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			return json({ canUpgrade: await can(me.id, rid, "report:export") });
		}

		const paramsMatch = rest.match(/^\/service\/v1\/([^/]+)\/params$/);
		if (method === "GET" && paramsMatch) {
			const rid = decodeURIComponent(paramsMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			return json(report.state.parameters);
		}

		const single = rest.match(/^\/service\/v1\/([^/]+)$/);
		if (method === "GET" && single) {
			const rid = decodeURIComponent(single[1]);
			const report = reports.get(rid);
			return report ? json(report) : notFound(rid);
		}

		if (method === "POST" && rest === "/service/v2/get/state") {
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			const reportRid = payload.reportRid;
			if (typeof reportRid !== "string" || reportRid.length === 0) {
				return invalid("reportRid");
			}
			const report = reports.get(reportRid);
			if (!report) return notFound(reportRid);
			await assertAccess(reportRid, READ);
			return json({
				reportRid: report.rid,
				title: report.title,
				description: report.description,
				updatedAt: report.updatedAt,
				...report.state,
			});
		}

		if (method === "POST" && rest === "/service/v2/replace/state") {
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			const reportRid =
				typeof payload.reportRid === "string" ? payload.reportRid : "";
			if (!reportRid) return invalid("reportRid");
			const report = reports.get(reportRid);
			if (!report) return notFound(reportRid);
			await assertAccess(reportRid, WRITE);
			const nextRawState =
				payload.reportState && typeof payload.reportState === "object"
					? (payload.reportState as Record<string, unknown>)
					: payload.state && typeof payload.state === "object"
						? (payload.state as Record<string, unknown>)
						: payload;
			report.state = normalizeReportState(nextRawState, report.createdBy);
			report.revisionId += 1;
			touchReport(report);
			return json({
				reportRid: report.rid,
				revisionId: report.revisionId,
				...report.state,
			});
		}

		const snapshotsMatch = rest.match(/^\/service\/v2\/([^/]+)\/snapshots$/);
		if (method === "GET" && snapshotsMatch) {
			const rid = decodeURIComponent(snapshotsMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			return json({
				snapshotTimes: report.snapshots.map((s) => s.timestamp),
			});
		}

		const restoreMatch = rest.match(/^\/service\/v2\/([^/]+)\/restore$/);
		if (method === "POST" && restoreMatch) {
			const rid = decodeURIComponent(restoreMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const payload = await body();
			const timestamp = parseStringField(payload, [
				"timestamp",
				"snapshotTime",
				"time",
			]);
			const matching = timestamp
				? report.snapshots.find((s) => s.timestamp === timestamp)
				: report.snapshots.at(-1);
			if (!matching) return invalid("timestamp");
			report.state = clone(matching.state);
			report.revisionId += 1;
			touchReport(report);
			return json({
				reportRid: report.rid,
				revisionId: report.revisionId,
				...report.state,
			});
		}

		const otLoadMatch = rest.match(/^\/ot\/artifact\/(?:_load|_get)\/([^/]+)$/);
		if (method === "GET" && otLoadMatch) {
			const rid = decodeURIComponent(otLoadMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			return json({
				object: report.state,
				artifact: report.state,
				revisionId: report.revisionId,
			});
		}

		const otApplyMatch = rest.match(/^\/ot\/artifact\/_apply\/([^/]+)$/);
		if (method === "POST" && otApplyMatch) {
			const rid = decodeURIComponent(otApplyMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			if (governedRid(rid) && !(await authorize(rid, WRITE)).allowed)
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", errorInstanceId: crypto.randomUUID(), parameters: { reportRid: rid, operation: WRITE } }, { status: 403 });
			const clientId = url.searchParams.get("clientId") ?? crypto.randomUUID();
			const rawOps = await body();
			const ops = Array.isArray(rawOps) ? (rawOps as OtOperation[]) : [];
			const applied: AppliedOtOperation[] = [];
			for (const op of ops) {
				if (!op || typeof op !== "object" || typeof op.type !== "string")
					continue;
				applyOtOperationToState(report.state, op);
				report.revisionId += 1;
				const { type, ...restOp } = op;
				const payload =
					op.payload && typeof op.payload === "object"
						? (op.payload as Record<string, unknown>)
						: restOp;
				const entry: AppliedOtOperation = {
					clientId,
					operation: { type, payload },
					revisionId: report.revisionId,
				};
				report.operations.push(entry);
				applied.push(entry);
			}
			touchReport(report);
			return json({
				operations: applied,
				revisionId: report.revisionId,
			});
		}

		const otReceiveMatch = rest.match(/^\/ot\/artifact\/_receive\/([^/]+)$/);
		if (method === "GET" && otReceiveMatch) {
			const rid = decodeURIComponent(otReceiveMatch[1]);
			const report = reports.get(rid);
			if (!report) return notFound(rid);
			const lastRevisionId = Number(
				url.searchParams.get("lastRevisionId") ?? "0",
			);
			const operations = report.operations.filter(
				(op) => op.revisionId > lastRevisionId,
			);
			return json({
				operations,
				revisionId: report.revisionId,
			});
		}

		if ((method === "GET" || method === "POST") && rest === "/longpoll/v0/_poll") {
			await new Promise((resolve) => setTimeout(resolve, 30000));
			return json([]);
		}

		if (method === "GET" && rest === "/configuration/frontend")
			return json(await reportFrontendConfiguration());
		if (method === "GET" && rest === "/configuration/attachment")
			return json((await reportFrontendConfiguration()).attachment);
		if (method === "GET" && rest === "/configuration/widget-backends")
			return json((await kvGet<Record<string, unknown>>("report-configuration", "widget-backends")) ?? {});

		const allLocksMatch = rest.match(/^\/report-lock\/all-locks\/([^/]+)$/);
		if (method === "GET" && allLocksMatch) {
			const rid = decodeURIComponent(allLocksMatch[1]);
			const locks = await loadLocks(rid);
			const lockAndUsers: Array<{
				lock: { widgetId: string };
				user: string;
				expirationTimeMillis: number;
			}> = [];
			for (const [wid, entry] of locks) {
				lockAndUsers.push({
					lock: { widgetId: wid },
					user: entry.userId,
					expirationTimeMillis: Date.parse(entry.acquiredAt) + lockDuration,
				});
			}
			return json({ latestOffset: 0, lockAndUsers });
		}

		if (method === "POST" && rest === "/report-lock/lock-elements") {
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			const reportRid =
				typeof payload.reportRid === "string" ? payload.reportRid : "";
			const reqLocks = Array.isArray(payload.locks) ? payload.locks : [];
			if (!reportRid) return invalid("reportRid");
			await assertAccess(reportRid, WRITE);
			const locks = await loadLocks(reportRid);
			const userId = currentUser().id;
			const acquiredAt = now();
			const exp = Date.parse(acquiredAt) + lockDuration;
			const locksTaken: Array<{
				lock: { widgetId: string };
				user: string;
				expirationTimeMillis: number;
			}> = [];
			for (const item of reqLocks) {
				const wid =
					item && typeof item === "object"
						? String((item as Record<string, unknown>).widgetId ?? "")
						: "";
				if (!wid || (locks.has(wid) && locks.get(wid)?.userId !== userId)) continue;
				locks.set(wid, { userId, acquiredAt });
				locksTaken.push({
					lock: { widgetId: wid },
					user: userId,
					expirationTimeMillis: exp,
				});
			}
			await saveLocks(reportRid, locks);
			return json({
				locksLost: [],
				locksTaken,
				userId,
			});
		}

		if (method === "POST" && rest === "/report-lock/unlock-elements") {
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			const reportRid =
				typeof payload.reportRid === "string" ? payload.reportRid : "";
			const reqLocks = Array.isArray(payload.locks) ? payload.locks : [];
			if (!reportRid) return invalid("reportRid");
			await assertAccess(reportRid, WRITE);
			const locks = await loadLocks(reportRid);
			const userId = currentUser().id;
			const locksLost: Array<{ widgetId: string }> = [];
			for (const item of reqLocks) {
				const wid =
					item && typeof item === "object"
						? String((item as Record<string, unknown>).widgetId ?? "")
						: "";
				if (!wid || locks.get(wid)?.userId !== userId) continue;
				locks.delete(wid);
				locksLost.push({ widgetId: wid });
			}
			await saveLocks(reportRid, locks);
			return json({
				locksLost,
				locksTaken: [],
				userId,
			});
		}

		const lockReportMatch = rest.match(/^\/report-lock\/([^/]+)$/);
		if (method === "GET" && lockReportMatch) {
			const rid = decodeURIComponent(lockReportMatch[1]);
			return json(Object.fromEntries(await loadLocks(rid)));
		}

		const lockWidgetMatch = rest.match(
			/^\/report-lock\/([^/]+)\/widget\/([^/]+)\/(acquire|release)$/,
		);
		if (method === "POST" && lockWidgetMatch) {
			const rid = decodeURIComponent(lockWidgetMatch[1]);
			const widgetId = decodeURIComponent(lockWidgetMatch[2]);
			const action = lockWidgetMatch[3];
			await assertAccess(rid, WRITE);
			const locks = await loadLocks(rid);
			const userId = currentUser().id;
			const owner = locks.get(widgetId)?.userId;
			if (owner && owner !== userId) return json({ locked: true, widgetId, userId: owner });
			if (action === "acquire") locks.set(widgetId, { userId, acquiredAt: now() });
			else locks.delete(widgetId);
			await saveLocks(rid, locks);
			return json({ locked: action === "acquire", widgetId, userId });
		}

		const replacementsDirectMatch = rest.match(/^\/replacements\/([^/]+)$/);
		if (replacementsDirectMatch) {
			const rid = decodeURIComponent(replacementsDirectMatch[1]);
			const report = await loadReplacements(rid);
			if (!report) return notFound(rid);
			if (method === "GET") {
				return json(report?.primaryReplacement ?? null);
			}
			if (method === "POST") {
				const request = ((await body()) as Record<string, unknown>) ?? {};
				const size = typeof request.pageSize === "number" && request.pageSize > 0 ? request.pageSize : report.replacements.length || 100;
				const start = typeof request.pageToken === "string" ? Number(request.pageToken) || 0 : 0;
				const slice = report.replacements.slice(start, start + size);
				return json({
					replacements: slice,
					nextPageToken: start + size < report.replacements.length ? String(start + size) : null,
				});
			}
		}

		const replacementsListMatch = rest.match(
			/^\/replacements\/([^/]+)\/all-replacements$/,
		);
		if (method === "GET" && replacementsListMatch) {
			const rid = decodeURIComponent(replacementsListMatch[1]);
			const report = await loadReplacements(rid);
			return json({
				replacements: report?.replacements ?? [],
				nextPageToken: null,
			});
		}

		const primaryReplacementMatch = rest.match(
			/^\/replacements\/([^/]+)\/primary-replacement$/,
		);
		if (method === "GET" && primaryReplacementMatch) {
			const rid = decodeURIComponent(primaryReplacementMatch[1]);
			const report = await loadReplacements(rid);
			return json(report?.primaryReplacement ?? null);
		}

		const addReplacementMatch = rest.match(
			/^\/replacements\/([^/]+)\/(?:add-replacement|link)$/,
		);
		if (method === "POST" && addReplacementMatch) {
			const rid = decodeURIComponent(addReplacementMatch[1]);
			const report = await loadReplacements(rid);
			if (!report) return notFound(rid);
			await assertAccess(rid, WRITE);
			const payload = await body();
			const replacementRid = parseStringField(payload, [
				"replacementRid",
				"rid",
			]);
			if (replacementRid && !report.replacements.includes(replacementRid)) {
				report.replacements.push(replacementRid);
			}
			await saveReplacements(report);
			return json({ replacements: report.replacements });
		}

		const promoteReplacementMatch = rest.match(
			/^\/replacements\/([^/]+)\/(?:promote-replacement|promote)$/,
		);
		if (method === "POST" && promoteReplacementMatch) {
			const rid = decodeURIComponent(promoteReplacementMatch[1]);
			const report = await loadReplacements(rid);
			if (!report) return notFound(rid);
			await assertAccess(rid, WRITE);
			const payload = await body();
			const replacementRid = parseStringField(payload, [
				"replacementRid",
				"rid",
			]);
			if (replacementRid) {
				report.primaryReplacement = replacementRid;
				if (!report.replacements.includes(replacementRid)) {
					report.replacements.push(replacementRid);
				}
			}
			await saveReplacements(report);
			return json({ primaryReplacement: report.primaryReplacement });
		}

		const demoteReplacementMatch = rest.match(
			/^\/replacements\/([^/]+)\/demote-primary-replacement$/,
		);
		if (method === "POST" && demoteReplacementMatch) {
			const rid = decodeURIComponent(demoteReplacementMatch[1]);
			const report = await loadReplacements(rid);
			if (!report) return notFound(rid);
			await assertAccess(rid, WRITE);
			report.primaryReplacement = null;
			await saveReplacements(report);
			return json({ primaryReplacement: null });
		}

		const uploadAttachmentV1Match = rest.match(
			/^\/attachments\/upload\/([^/]+)$/,
		);
		if (
			(method === "PUT" || method === "POST") &&
			uploadAttachmentV1Match &&
			uploadAttachmentV1Match[1] !== "v2"
		) {
			const filename = decodeURIComponent(uploadAttachmentV1Match[1]);
			const mediaType =
				req.headers.get("content-type") ?? "application/octet-stream";
			const buf = new Uint8Array(await req.arrayBuffer());
			const attachmentRid = `ri.report.main.attachment.${crypto.randomUUID()}`;
			const entry: AttachmentEntry = {
				rid: attachmentRid,
				reportRid: "",
				filename,
				mediaType,
				sizeBytes: buf.byteLength,
				trashed: false,
				createdAt: now(),
				createdBy: currentUser().id,
				bytes: buf,
			};
			attachments.set(attachmentRid, entry);
			await saveAttachment(entry);
			return json(attachmentRid);
		}

		const uploadAttachmentMatch = rest.match(
			/^\/attachments\/upload\/v2\/([^/]+)$/,
		);
		if (method === "POST" && uploadAttachmentMatch) {
			const reportRid = decodeURIComponent(uploadAttachmentMatch[1]);
			if (governedRid(reportRid) && !(await authorize(reportRid, WRITE)).allowed) return notFound(reportRid);
			const filename = url.searchParams.get("filename") ?? "attachment.bin";
			const mediaType =
				url.searchParams.get("mediaType") ??
				req.headers.get("content-type") ??
				"application/octet-stream";
			const buf = new Uint8Array(await req.arrayBuffer());
			const attachmentRid = `ri.report.main.attachment.${crypto.randomUUID()}`;
			const entry: AttachmentEntry = {
				rid: attachmentRid,
				reportRid,
				filename,
				mediaType,
				sizeBytes: buf.byteLength,
				trashed: false,
				createdAt: now(),
				createdBy: currentUser().id,
				bytes: buf,
			};
			attachments.set(attachmentRid, entry);
			await saveAttachment(entry);
			return json({
				attachmentRid,
				rid: attachmentRid,
				filename,
				mediaType,
				sizeBytes: entry.sizeBytes,
			});
		}

		const attachmentExistsMatch = rest.match(
			/^\/attachments\/([^/]+)\/exists$/,
		);
		if (method === "GET" && attachmentExistsMatch) {
			const attachmentRid = decodeURIComponent(attachmentExistsMatch[1]);
			const entry = await attachmentOf(attachmentRid);
			return json(Boolean(entry && !entry.trashed && (await attachmentAllowed(entry, READ))));
		}

		const attachmentMetadataMatch = rest.match(
			/^\/attachments\/([^/]+)\/metadata$/,
		);
		if (method === "GET" && attachmentMetadataMatch) {
			const attachmentRid = decodeURIComponent(attachmentMetadataMatch[1]);
			const entry = await attachmentOf(attachmentRid);
			if (!entry || !(await attachmentAllowed(entry, READ))) return notFound(attachmentRid);
			return json({
				attachmentRid: entry.rid,
				reportRid: entry.reportRid,
				filename: entry.filename,
				mediaType: entry.mediaType,
				sizeBytes: entry.sizeBytes,
				trashed: entry.trashed,
				createdAt: entry.createdAt,
			});
		}

		const attachmentTrashMatch = rest.match(/^\/attachments\/([^/]+)\/trash$/);
		if (method === "POST" && attachmentTrashMatch) {
			const attachmentRid = decodeURIComponent(attachmentTrashMatch[1]);
			const entry = await attachmentOf(attachmentRid);
			if (!entry || !(await attachmentAllowed(entry, READ))) return notFound(attachmentRid);
			if (!(await attachmentAllowed(entry, WRITE))) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 403 });
			const payload = ((await body()) as Record<string, unknown>) ?? {};
			if (payload.trashStatus !== undefined && typeof payload.trashStatus !== "boolean")
				return invalid("trashStatus");
			entry.trashed = payload.trashStatus ?? true;
			await saveAttachment(entry);
			return json({ attachmentRid, trashed: entry.trashed });
		}

		const attachmentSingleMatch = rest.match(/^\/attachments\/([^/]+)$/);
		if (attachmentSingleMatch) {
			const attachmentRid = decodeURIComponent(attachmentSingleMatch[1]);
			if (method === "DELETE") {
				const target = await attachmentOf(attachmentRid);
				if (!target || !(await attachmentAllowed(target, READ))) return notFound(attachmentRid);
				if (!(await attachmentAllowed(target, WRITE))) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 403 });
				attachments.delete(attachmentRid);
				await pg`delete from kv where namespace = 'report-attachments' and key = ${attachmentRid}`;
				return json({ deleted: true, attachmentRid });
			}
			if (method === "GET") {
				const entry = await attachmentOf(attachmentRid);
				if (!entry || entry.trashed || !(await attachmentAllowed(entry, READ))) return notFound(attachmentRid);
				const headers = userContentHeaders(entry.mediaType);
				const inline = ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(headers["content-type"]);
				return new Response(entry.bytes, {
					headers: inline && (entry.reportRid || entry.createdBy === currentUser().id)
						? { ...headers, "content-disposition": "inline" }
						: headers,
				});
			}
		}

		return undefined;
	},
};

export default {
	...svc,
	handle: async (ctx) => {
		const response = await svc.handle(ctx);
		const rest = ctx.path.slice(prefix.length);
		const readOnly = rest === "/service/v2/get/state" || /\/(?:get-updated-widget-state|update-status)$/.test(rest);
		if (response?.ok && ctx.method !== "GET" && !readOnly && (
			rest.startsWith("/service/") ||
			rest.startsWith("/ot/artifact/_apply/") ||
			rest.startsWith("/replacements/")
		)) await saveReports();
		return response;
	},
} satisfies Service;

onDemoPurge(() => {
	const seeded = ["ri.report.main.report.00000000-0000-4000-8000-000000000001", "ri.report.main.report.00000000-0000-4000-8000-000000000002"];
	if (seeded.map((rid) => reports.delete(rid)).some(Boolean)) return saveReports();
});

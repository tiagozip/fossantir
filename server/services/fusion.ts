import { defaultProjectRid, onDemoPurge } from "../lib/demo-data";
import { demoData } from "../lib/demo-data";
import { conjureErrorResponse } from "../lib/conjure";
import type { ServerWebSocket } from "bun";
import emptyState from "../data/fusion-empty.json";
import { kvSet, pg } from "../db";
import {
	applyOperations,
	errorText,
	evaluateCell,
	fromJson,
	type LibraryState,
	loadLibrary,
	newContext,
} from "../lib/fusion-engine";
import { failedPrecondition } from "../lib/conjure";
import { type CurrentUser, currentUser, userContext } from "../lib/current-user";
import { namespaces } from "../lib/fusion-functions";
import {
	indexedSources,
	listSyncs,
	searchIndexedSources,
	staleSourcesOf,
	startSyncing,
	stopSyncing,
	suggestMatchingValues,
	triggerSync,
} from "../lib/fusion-sources";
import { byRid, me, now, resources, scheduleFlush } from "../lib/store";
import { assertAccess, authorize, READ, WRITE } from "../lib/access";
import { assertMarkingAccess } from "../lib/markings-enforce";
import { convertWorkbook, type WorkbookSheet } from "../lib/workbook";
import { json, type Service } from "../router";
import { parseCsv } from "./foundry-sql-server";
import { getBlob } from "./blobster";

type Cell = { value: string | number | boolean | null; formula?: string };

type Sheet = {
	id: string;
	name: string;
	rowCount: number;
	columnCount: number;
	cells: Record<string, Cell>;
};

type StoredCell = {
	cell: { type: string; valueKey: number; rawValueKey: number | null };
	formatId: number | null;
	borderFormatId: number | null;
	type: string;
};
type StoredSheet = Omit<
	typeof emptyState.sheets.sheet1,
	"cells" | "rows" | "columns" | "stringMap"
> & {
	cells: Record<string, Record<string, StoredCell>>;
	rows: Record<
		string,
		{
			height: number | null;
			hidden: boolean | null;
			formatId: number | null;
			type: string;
		}
	>;
	columns: Record<
		string,
		{
			width: number | null;
			hidden: boolean | null;
			formatId: number | null;
			type: string;
		}
	>;
	stringMap: { entries: [number, string, number][]; nextKeyOpt: number | null };
};
type StoredState = Omit<typeof emptyState, "sheets" | "sheetOrdering"> & {
	sheets: Record<string, StoredSheet>;
	sheetOrdering: Record<string, number>;
};
type Operation = {
	type: string;
	sheetId: string;
	sheetName?: string;
	newRows?: string[];
	newColumns?: string[];
	rowBefore?: null;
	rowAfter?: null;
	columnBefore?: null;
	columnAfter?: null;
	cells?: Record<
		string,
		Record<string, { type: string; value: string; rawValue?: string } | null>
	>;
};
type AppliedOperation = {
	operation: Operation;
	revisionId: number;
	clientId: string;
};

type Snapshot = {
	object: StoredState;
	metadata: {
		revisionId: number;
		timestamp: string;
		description: string;
		contributorIds: string[];
		clientType: string;
	};
};

type Document = {
	rid: string;
	version: number;
	sheets: Sheet[];
	state: StoredState;
	library?: LibraryState;
	operations: AppliedOperation[];
	snapshots: Record<string, Snapshot>;
	regions: Region[];
	sourcesRefreshedAt?: number;
};

export type RegionColumn = { id: string; header: string };
export type RegionRow = { rowId: string; values: Record<string, string> };
export type Region = {
	id: string;
	name: string;
	sheetId: string;
	columns: RegionColumn[];
	rows: RegionRow[];
};

const prefix = "/fusion/api";
const serverClient = "ri.fusion.server";
const formatOnly = new Set([
	"setCellFormat_V1",
	"setBorderFormat_V1",
	"overlayCellFormat_V1",
	"overlayBorderFormat_V1",
	"overlayColumnFormat_V1",
	"overlayRowFormat_V1",
	"setColumnWidth_V1",
	"setRowHeight_V1",
	"hideRows_V1",
	"hideCols_V1",
	"setFrozenRow_V1",
	"setFrozenCol_V1",
	"setSheetGridHidden_V1",
	"setSheetSearchPanelHidden_V1",
	"updateDocumentProps_V1",
	"format_V4",
]);
const homeRid = "ri.compass.main.folder.home";
const documents = new Map<string, Document>();

const newSheet = (name: string): Sheet => ({
	id: crypto.randomUUID(),
	name,
	rowCount: 1000,
	columnCount: 26,
	cells: {},
});

const saving = new WeakMap<Document, Promise<unknown>>();

const save = (doc: Document) => {
	const write = async () => {
		if (documents.get(doc.rid) !== doc) return;
		await kvSet("fusion", doc.rid, {
			version: doc.version,
			state: doc.state,
			operations: doc.operations.slice(-500),
			snapshots: doc.snapshots,
			regions: doc.regions,
			sourcesRefreshedAt: doc.sourcesRefreshedAt,
		});
	};
	const next = (saving.get(doc) ?? Promise.resolve()).then(write, write);
	saving.set(doc, next);
	return next;
};

export const create = (
	name: string,
	parent?: string,
	rid = `ri.fusion.main.document.${crypto.randomUUID()}`,
) => {
	const stamp = now();
	const doc: Document = {
		rid,
		version: 0,
		sheets: [newSheet("Sheet1")],
		state: structuredClone(emptyState),
		operations: [],
		snapshots: {},
		regions: [],
	};
	documents.set(rid, doc);
	if (!byRid(rid))
		resources.push({
			rid,
			name,
			type: "fusion-document" as never,
			parent:
				parent && byRid(parent) ? parent : defaultProjectRid(),
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
		});
	Promise.resolve(save(doc)).catch(console.error);
	return rid;
};

const cellId = (sequence: number) =>
	`:!!!9~0459${sequence.toString(36).padStart(4, "0")}`;

const workbookOperations = (sheets: WorkbookSheet[]) => {
	let sequence = 0;
	const next = () => cellId(sequence++);
	return sheets.flatMap((sheet, index): Operation[] => {
		const sheetId = `sheet${index + 1}`;
		const grid = parseCsv(sheet.content);
		const rows = grid.map(() => next());
		const width = grid.reduce((most, line) => Math.max(most, line.length), 0);
		const columns = Array.from({ length: width }, () => next());
		const cells: Operation["cells"] = {};
		for (const [row, line] of grid.entries())
			for (const [column, value] of line.entries()) {
				if (value === "") continue;
				cells[rows[row]] ??= {};
				cells[rows[row]][columns[column]] = {
					type: "literal",
					value,
					rawValue: value,
				};
			}
		return [
			...(index === 0 ? [] : [{ type: "addSheet_V2", sheetId }]),
			{ type: "renameSheet_V1", sheetId, sheetName: sheet.name },
			...(rows.length
				? [
						{
							type: "addRow_V2",
							sheetId,
							newRows: rows,
							rowBefore: null,
							rowAfter: null,
						},
					]
				: []),
			...(columns.length
				? [
						{
							type: "addColumn_V3",
							sheetId,
							newColumns: columns,
							columnBefore: null,
							columnAfter: null,
						},
					]
				: []),
			...(Object.keys(cells).length
				? [{ type: "setCell_V3", sheetId, cells }]
				: []),
		];
	});
};

export const fillFromWorkbook = async (rid: string, sheets: WorkbookSheet[]) => {
	const doc = documents.get(rid);
	const lib = await loadLibrary();
	if (!doc || !lib) return false;
	const operations = workbookOperations(sheets);
	doc.library ??= fromJson(lib, doc.state);
	const next = applyOperations(lib, doc.library, operations);
	doc.library = next;
	doc.state = next.toJSON() as unknown as StoredState;
	doc.operations.push(
		...operations.map((operation) => ({
			operation,
			revisionId: ++doc.version,
			clientId: serverClient,
		})),
	);
	await save(doc);
	return true;
};

type StoredDocument = {
	version: number;
	state: StoredState;
	operations: AppliedOperation[];
	snapshots: Record<string, Snapshot>;
	regions?: Region[];
	sourcesRefreshedAt?: number;
};

for (const row of (await pg`select key, value from kv where namespace = 'fusion'`) as {
	key: string;
	value: StoredDocument;
}[])
	documents.set(row.key, {
		rid: row.key,
		version: row.value.version,
		sheets: [newSheet("Sheet1")],
		state: row.value.state,
		operations: row.value.operations ?? [],
		snapshots: row.value.snapshots ?? {},
		regions: row.value.regions ?? [],
		sourcesRefreshedAt: row.value.sourcesRefreshedAt,
	});

if (demoData() && !documents.has("ri.fusion.main.document.welcome"))
	create("Welcome sheet", undefined, "ri.fusion.main.document.welcome");

export const updateObjectSession = async (rid: string, force: boolean) => {
	const doc = documents.get(rid);
	if (!doc) return notFound(rid);
	await assertAccess(rid, WRITE);
	const lib = await loadLibrary();
	if (!lib) return failedPrecondition("Fusion:EngineUnavailable");
	if (!force && Date.now() - (doc.sourcesRefreshedAt ?? 0) < 30_000) return json({});
	const invalidations = formulaCells(doc.state);
	if (!invalidations.length) return json({});
	const increment = { type: "versionInc_V2", invalidations, resolvedCellsToUpdate: {} };
	try {
		doc.library ??= fromJson(lib, doc.state);
		const next = applyOperations(lib, doc.library, [increment]);
		doc.library = next;
		doc.state = next.toJSON() as StoredState;
	} catch (error) {
		return json({ errorCode: "INVALID_ARGUMENT", errorName: "Fusion:InvalidOperation", parameters: { message: errorText(error) } }, { status: 400 });
	}
	doc.operations.push({ operation: increment as unknown as Operation, revisionId: ++doc.version, clientId: serverClient });
	doc.sourcesRefreshedAt = Date.now();
	await save(doc);
	return json({});
};

const formulaCells = (state: StoredState) =>
	Object.entries(state.sheets).flatMap(([sheet, content]) =>
		Object.entries(content.cells).flatMap(([row, cells]) =>
			Object.entries(cells)
				.filter(
					([, cell]) => (cell.cell as { type: string }).type === "I_expression",
				)
				.map(([col]) => ({ type: "single", sheet, row, col })),
		),
	);

const notFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Fusion:DocumentNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { documentRid: rid },
		},
		{ status: 404 },
	);

const view = (doc: Document) => {
	const res = byRid(doc.rid);
	return {
		rid: doc.rid,
		name: res?.name ?? "Untitled",
		version: doc.version,
		parent: res?.parent ?? homeRid,
		createdBy: res?.createdBy ?? me.id,
		createdAt: res?.createdAt ?? now(),
		updatedAt: res?.updatedAt ?? now(),
		sheets: doc.sheets,
	};
};


let gridSequence = 0;
const gridKey = () =>
	`:!!!9~0459${Date.now().toString(36)}${(gridSequence++).toString(36).padStart(4, "0")}`;

const mirror = async (doc: Document, operations: Operation[]) => {
	const lib = await loadLibrary();
	if (!lib || !operations.length) return;
	try {
		doc.library ??= fromJson(lib, doc.state);
		const next = applyOperations(lib, doc.library, operations);
		doc.library = next;
		doc.state = next.toJSON() as unknown as StoredState;
		doc.operations.push(
			...operations.map((operation) => ({
				operation,
				revisionId: ++doc.version,
				clientId: serverClient,
			})),
		);
	} catch (error) {
		console.error(`[fusion] region mirror failed: ${errorText(error)}`);
	}
};

const literal = (value: string) => ({
	type: "literal",
	value,
	rawValue: value,
});

const rowCells = (row: RegionRow) => ({
	[row.rowId]: Object.fromEntries(
		Object.entries(row.values).map(([id, value]) => [id, literal(value)]),
	),
});

const firstSheet = (doc: Document) =>
	Object.entries(doc.state.sheetOrdering ?? {}).sort(
		(a, b) => a[1] - b[1],
	)[0]?.[0] ?? "sheet1";

export const describeRegion = (region: Region) => ({
	id: region.id,
	regionId: region.id,
	name: region.name,
	regionName: region.name,
	sheetId: region.sheetId,
	columns: region.columns,
	rowCount: region.rows.length,
});

export const regionsOf = (rid: string) => documents.get(rid)?.regions;

export const sheetForExport = async (rid: string, sheetId: string) => {
	const doc = documents.get(rid);
	const sheet = doc?.state.sheets[sheetId];
	if (!doc || !sheet) return undefined;
	const lib = await loadLibrary();
	if (!lib) return undefined;
	const state = fromJson(lib, doc.state);
	const context = newContext(state);
	const rows = Object.keys(sheet.rows).sort();
	const columns = Object.keys(sheet.columns).sort();
	return Promise.all(rows.map(async (row) => Promise.all(columns.map(async (column) => {
		const result = await evaluateCell(state, sheetId, row, column, context);
		if (result.type === "error") throw new Error(String(result.errorMessage));
		return result.result ?? null;
	}))));
};

export const regionOf = (rid: string, regionId: string) =>
	documents.get(rid)?.regions.find((region) => region.id === regionId);

const cleanValues = (region: Region, values: unknown) => {
	const out: Record<string, string> = {};
	if (!values || typeof values !== "object") return out;
	for (const [key, value] of Object.entries(values)) {
		const column =
			region.columns.find((item) => item.id === key) ??
			region.columns.find((item) => item.header === key);
		if (!column || value === null || value === undefined) continue;
		const input = typeof value === "object" && "cellValue" in value ? value.cellValue : value;
		const scalar = input && typeof input === "object" && "type" in input ? (input as Record<string, unknown>)[String(input.type)] : input;
		out[column.id] = String(scalar ?? "");
	}
	return out;
};

export const createRegion = async (
	rid: string,
	request: { columnNames?: unknown; regionName?: unknown; sheetId?: unknown },
) => {
	const doc = documents.get(rid);
	if (!doc) return undefined;
	const names = Array.isArray(request.columnNames)
		? request.columnNames.map(String)
		: [];
	const sheetId =
		typeof request.sheetId === "string" && doc.state.sheets[request.sheetId]
			? request.sheetId
			: firstSheet(doc);
	const region: Region = {
		id: crypto.randomUUID(),
		name:
			typeof request.regionName === "string" && request.regionName
				? request.regionName
				: `Region ${doc.regions.length + 1}`,
		sheetId,
		columns: (names.length ? names : [""]).map((header) => ({
			id: gridKey(),
			header,
		})),
		rows: [],
	};
	doc.regions.push(region);
	const header = gridKey();
	await mirror(doc, [
		{
			type: "addColumn_V3",
			sheetId,
			newColumns: region.columns.map((column) => column.id),
			columnBefore: null,
			columnAfter: null,
		},
		{
			type: "addRow_V2",
			sheetId,
			newRows: [header],
			rowBefore: null,
			rowAfter: null,
		},
		{
			type: "setCell_V3",
			sheetId,
			cells: {
				[header]: Object.fromEntries(
					region.columns
						.filter((column) => column.header)
						.map((column) => [column.id, literal(column.header)]),
				),
			},
		},
	]);
	await save(doc);
	return region;
};

export const updateRegionColumns = async (
	rid: string,
	regionId: string,
	columnNames: unknown,
) => {
	const doc = documents.get(rid);
	const region = regionOf(rid, regionId);
	if (!doc || !region || !Array.isArray(columnNames)) return region;
	const names = columnNames.map(String);
	const blank =
		region.columns.length === 1 && region.columns[0].header === ""
			? region.columns[0]
			: undefined;
	if (blank && names.length) blank.header = names[0];
	const added = names
		.filter((name) => !region.columns.some((column) => column.header === name))
		.map((header) => ({ id: gridKey(), header }));
	region.columns.push(...added);
	if (added.length)
		await mirror(doc, [
			{
				type: "addColumn_V3",
				sheetId: region.sheetId,
				newColumns: added.map((column) => column.id),
				columnBefore: null,
				columnAfter: null,
			},
		]);
	await save(doc);
	return region;
};

export const appendRows = async (
	rid: string,
	regionId: string,
	rows: unknown[],
) => {
	const doc = documents.get(rid);
	const region = regionOf(rid, regionId);
	if (!doc || !region) return undefined;
	const added = rows.map((values) => ({
		rowId: gridKey(),
		values: cleanValues(region, values),
	}));
	region.rows.push(...added);
	await mirror(doc, [
		{
			type: "addRow_V2",
			sheetId: region.sheetId,
			newRows: added.map((row) => row.rowId),
			rowBefore: null,
			rowAfter: null,
		},
		{
			type: "setCell_V3",
			sheetId: region.sheetId,
			cells: Object.assign({}, ...added.map(rowCells)),
		},
	]);
	await save(doc);
	return added;
};

export const updateRow = async (
	rid: string,
	regionId: string,
	rowId: string,
	values: unknown,
) => {
	const doc = documents.get(rid);
	const region = regionOf(rid, regionId);
	const row = region?.rows.find((item) => item.rowId === rowId);
	if (!doc || !region || !row) return undefined;
	const changed = cleanValues(region, values);
	Object.assign(row.values, changed);
	await mirror(doc, [
		{
			type: "setCell_V3",
			sheetId: region.sheetId,
			cells: rowCells({ rowId, values: changed }),
		},
	]);
	await save(doc);
	return row;
};

export const rowsByKey = (region: Region, columnId: string, value: string) => {
	const column =
		region.columns.find((item) => item.id === columnId) ??
		region.columns.find((item) => item.header === columnId);
	return column
		? region.rows.filter((row) => row.values[column.id] === value)
		: [];
};

const regionNotFound = (rid: string, regionId: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Fusion:RegionNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { documentRid: rid, regionId },
		},
		{ status: 404 },
	);

const rowsBody = (rows: RegionRow[]) => ({ rows });

export const regionsRoute = async (
	rest: string,
	method: string,
	body: () => Promise<any>,
) => {
	const match = rest.match(
		/^\/regions\/v1\/([^/]+)(?:\/(region|sync-region)(?:\/([^/]+))?(\/.*)?)?$/,
	);
	if (!match) return undefined;
	const rid = decodeURIComponent(match[1]);
	const doc = documents.get(rid);
	if (!doc) return notFound(rid);
	const [, , kind, rawRegionId, tail = ""] = match;
	const readOnly = method === "GET" || (method === "POST" && (tail === "/rows/all" || tail === "/rows" || tail === "/rows-by-key-value"));
	await assertAccess(rid, readOnly ? READ : WRITE);
	if (!kind && method === "GET")
		return json({ regions: doc.regions.map(describeRegion) });
	if (kind === "region" && !rawRegionId && method === "POST") {
		const region = await createRegion(rid, (await body()) ?? {});
		return region ? json({ regionId: region.id }) : notFound(rid);
	}
	if (!rawRegionId) return undefined;
	const regionId = decodeURIComponent(rawRegionId);
	const region = regionOf(rid, regionId);
	if (!region) return regionNotFound(rid, regionId);
	if (kind === "sync-region" && method === "POST") {
		const request = (await body()) ?? {};
		if (Array.isArray(request.columnNames))
			await updateRegionColumns(rid, regionId, request.columnNames);
		return json({ region: describeRegion(region) });
	}
	if (!tail && method === "GET") return json({ region: describeRegion(region) });
	if (!tail && method === "POST") {
		const request = (await body()) ?? {};
		const updated = await updateRegionColumns(
			rid,
			regionId,
			request.columnNames,
		);
		return json({ region: updated && describeRegion(updated) });
	}
	if (method !== "POST") return undefined;
	if (tail === "/rows/all") return json(rowsBody(region.rows));
	const request = (await body()) ?? {};
	if (tail === "/append") {
		const rows = Array.isArray(request.rows)
			? request.rows.map((row: any) => row?.values ?? row)
			: [request.values ?? {}];
		const added = (await appendRows(rid, regionId, rows)) ?? [];
		return json({ rowIds: added.map((row) => row.rowId), ...rowsBody(added) });
	}
	if (tail === "/update") {
		const row = await updateRow(
			rid,
			regionId,
			String(request.rowId ?? ""),
			request.values,
		);
		return row
			? json(row)
			: json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Fusion:RowNotFound",
						parameters: { documentRid: rid, regionId, rowId: request.rowId },
					},
					{ status: 404 },
				);
	}
	if (tail === "/upsert") {
		if (Array.isArray(request.rows)) {
			const rowIds: string[] = [];
			for (const input of request.rows) {
				const key = region.columns.find((column) => column.id === input.keyColId || column.header === input.keyColId);
				const values = cleanValues(region, input.columnsById);
				const existing = key && input.keyValue != null
					? rowsByKey(region, key.id, String(input.keyValue))[0]
					: undefined;
				const row = existing
					? await updateRow(rid, regionId, existing.rowId, values)
					: (await appendRows(rid, regionId, [{ ...values, ...(key && input.keyValue != null ? { [key.id]: input.keyValue } : {}) }]))?.[0];
				if (row) rowIds.push(row.rowId);
			}
			return json({ rowIds });
		}
		const keyColumn = String(request.keyColumnId ?? request.columnId ?? "");
		const values = cleanValues(region, request.values);
		const key = region.columns.find((column) => column.id === keyColumn || column.header === keyColumn);
		const existing = key ? rowsByKey(region, key.id, values[key.id] ?? "")[0] : undefined;
		const row = existing
			? await updateRow(rid, regionId, existing.rowId, values)
			: (await appendRows(rid, regionId, [values]))?.[0];
		return json(row);
	}
	if (tail === "/rows") {
		const ids = new Set(
			(Array.isArray(request.rowIds) ? request.rowIds : Array.isArray(request.rows) ? request.rows : []).map((item: unknown) => String(typeof item === "object" && item !== null ? (item as { rowId?: string }).rowId : item)),
		);
		return json(rowsBody(region.rows.filter((row) => ids.has(row.rowId))));
	}
	if (tail === "/rows-by-key-value")
		return json(
			rowsBody(
				rowsByKey(
					region,
					String(request.columnId ?? request.keyColumnId ?? ""),
					String(request.value ?? request.keyValue ?? ""),
				),
			),
		);
	return undefined;
};

const svc: Service = {
	name: "fusion",
	prefix,
	handle: async ({ path, method, url, body, req }) => {
		const rest = path.slice(prefix.length);

		if (rest.startsWith("/regions/v1/")) return regionsRoute(rest, method, body);

		if (rest === "/search-sources/sources" && method === "POST")
			return json({ sources: await indexedSources() });

		if (rest === "/search-sources/stale-sources" && method === "POST") {
			const request = (await body()) ?? {};
			const sources: Record<string, unknown> = {};
			for (const [ref, entry] of Object.entries(request.sources ?? {})) {
				const datasetRid = (entry as { foundry?: { datasetRid?: unknown } } | null)?.foundry?.datasetRid;
				if (typeof datasetRid === "string" && !(await authorize(datasetRid, READ)).allowed) continue;
				sources[ref] = entry;
			}
			return json(staleSourcesOf({ ...request, sources }));
		}

		if (rest === "/search/context-search" && method === "POST")
			return json(await searchIndexedSources(await body()));

		if (rest === "/search/suggest" && method === "POST")
			return json(await suggestMatchingValues((await body()) ?? {}));

		if (rest === "/longpoll/v0/_poll" && method === "POST") {
			const subscriptions = await body();
			await Bun.sleep(1000);
			const requested = Array.isArray(subscriptions) ? subscriptions.slice(0, 1000) : [];
			const readable = new Map<string, boolean>();
			for (const subscription of requested) {
				const id = String(subscription?.artifactId ?? "");
				if (readable.has(id)) continue;
				readable.set(id, !documents.has(id) || (await authorize(id, READ)).allowed);
			}
			return json(
				requested.map((subscription) => ({
					type: "ot_artifact",
					id: subscription.id,
					artifactId: subscription.artifactId,
					operations: readable.get(String(subscription?.artifactId ?? ""))
						? (documents
								.get(subscription.artifactId)
								?.operations.filter(
									(entry) => entry.revisionId > subscription.revisionId,
								) ?? [])
						: [],
				})),
			);
		}

		if (rest === "/namespaces" && method === "GET")
			return json({ namespaces, enabledExperimental: [] });

		if (
			method === "POST" &&
			["/documents/create/v3", "/documents/create-autosaved/v2"].includes(rest)
		) {
			const b = await body();
			if (typeof b?.parent === "string") await assertAccess(b.parent, WRITE);
			const rid = create(b?.name ?? "Untitled sheet", b?.parent);
			const doc = documents.get(rid);
			if (b?.initialState && doc) {
				doc.state = b.initialState;
				await save(doc);
			}
			return json(rid);
		}

		const apply = rest.match(/^\/ot\/artifact\/_apply\/([^/]+)$/);
		if (apply && method === "POST") {
			const rid = decodeURIComponent(apply[1]);
			const doc = documents.get(rid);
			if (!doc) return notFound(rid);
			await assertAccess(rid, WRITE);
			if (Number(url.searchParams.get("baseRevisionId")) !== doc.version)
				return json(
					{ errorCode: "CONFLICT", errorName: "Fusion:RevisionConflict" },
					{ status: 409 },
				);
			const operations = (await body()) as Operation[];
			if (!Array.isArray(operations))
				return conjureErrorResponse("INVALID_ARGUMENT");
			const lib = await loadLibrary();
			if (!lib) return failedPrecondition("Fusion:EngineUnavailable");
			let next: LibraryState;
			try {
				doc.library ??= fromJson(lib, doc.state);
				next = applyOperations(lib, doc.library, operations);
			} catch (error) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "Fusion:InvalidOperation",
						parameters: { message: errorText(error) },
					},
					{ status: 400 },
				);
			}
			const clientId = url.searchParams.get("clientId") ?? "";
			const recalculate = operations.some(
				(operation) => !formatOnly.has((operation as Operation).type),
			);
			const increment = {
				type: "versionInc_V2",
				invalidations: formulaCells(next.toJSON() as unknown as StoredState),
				resolvedCellsToUpdate: {},
			};
			if (recalculate && increment.invalidations.length > 0) {
				try {
					next = applyOperations(lib, next, [increment]);
				} catch (error) {
					return json(
						{
							errorCode: "INTERNAL",
							errorName: "Fusion:RecalculationFailed",
							parameters: { message: errorText(error) },
						},
						{ status: 500 },
					);
				}
			}
			const applied = [
				...operations.map((operation) => ({
					operation,
					revisionId: ++doc.version,
					clientId,
				})),
				...(recalculate && increment.invalidations.length > 0
					? [
							{
								operation: increment,
								revisionId: ++doc.version,
								clientId: serverClient,
							},
						]
					: []),
			] as AppliedOperation[];
			doc.library = next;
			doc.state = next.toJSON() as unknown as StoredState;
			doc.operations.push(...applied);
			const resource = byRid(rid);
			if (resource) resource.updatedAt = now();
			await save(doc);
			return json({
				artifactId: rid,
				revisionId: doc.version,
				operations: applied,
			});
		}

		const history = rest.match(
			/^\/ot\/artifact\/(_commit_metadata|_create_commit_checked|_commit|_delete_commit|_restore)\/([^/]+)$/,
		);
		if (history) {
			const rid = decodeURIComponent(history[2]);
			const doc = documents.get(rid);
			if (!doc) return notFound(rid);
			await assertAccess(rid, history[1] === "_commit_metadata" || history[1] === "_commit" ? READ : WRITE);
			if (history[1] === "_commit_metadata" && method === "GET")
				return json({
					commitMetadataByRevisionId: Object.fromEntries(
						Object.entries(doc.snapshots).map(([revision, snapshot]) => [
							revision,
							snapshot.metadata,
						]),
					),
				});
			if (history[1] === "_create_commit_checked" && method === "POST") {
				const request = await body();
				const metadata = {
					revisionId: doc.version,
					timestamp: now(),
					description: request?.description ?? "",
					contributorIds: [me.id],
					clientType: "USER",
				};
				doc.snapshots[doc.version] = {
					object: structuredClone(doc.state),
					metadata,
				};
				await save(doc);
				return json({ type: "revision", revision: doc.version });
			}
			if (history[1] === "_restore" && method === "POST") {
				const request = await body();
				const snapshot =
					doc.snapshots[String(request?.revision || request?.revisionId)];
				if (!snapshot) return json({ errorMessage: "Revision not found" });
				doc.state = structuredClone(snapshot.object);
				doc.library = undefined;
				doc.version += 1;
				const resource = byRid(rid);
				if (resource) resource.updatedAt = now();
				await save(doc);
				return json({});
			}
			const revision = url.searchParams.get("revision") ?? "";
			const snapshot = doc.snapshots[revision];
			if (!snapshot) return notFound(rid);
			if (history[1] === "_commit" && method === "GET") return json(snapshot);
			if (history[1] === "_delete_commit" && method === "DELETE") {
				delete doc.snapshots[revision];
				await save(doc);
				return new Response(null, { status: 204 });
			}
			return undefined;
		}

		const artifact = rest.match(/^\/ot\/artifact\/(_get|_get_lite)\/([^/]+)$/);
		if (artifact && method === "GET") {
			const rid = decodeURIComponent(artifact[2]);
			const doc = documents.get(rid);
			if (!doc) return notFound(rid);
			await assertAccess(rid, READ);
			return json({
				artifactId: rid,
				revisionId: doc.version,
				object: doc.state,
			});
		}

		if (rest === "/excel/ping" && method === "GET") {
			await pg`select 1`;
			return json("pong");
		}

		if (rest.startsWith("/excel/") && method === "GET") return undefined;

		if (rest.startsWith("/excel/")) {
			if (method !== "POST") return undefined;
			const filename = url.searchParams.get("filename") ?? "Imported sheet";
			const parent = url.searchParams.get("parent") ?? undefined;
			const name = filename.replace(/\.[^.]+$/, "");
			if (
				rest === "/excel/trigger-import" ||
				rest === "/excel/trigger-import/v2" ||
				rest === "/excel/import-from-salt" ||
				rest === "/excel/import-from-salt/v2" ||
				rest === "/excel/trigger-import-from-salt" ||
				rest === "/excel/v2/import-from-salt" ||
				rest === "/excel/v2/trigger-import-from-salt"
			) {
				const saltRid = url.searchParams.get("saltRid");
				const saltImport = rest.includes("import-from-salt");
				if (saltImport && !saltRid) return conjureErrorResponse("INVALID_ARGUMENT");
				if (saltRid) {
					await assertAccess(saltRid, READ);
					await assertMarkingAccess(currentUser(), saltRid);
				}
				if (parent) await assertAccess(parent, WRITE);
				const blob = saltImport && saltRid ? await getBlob(saltRid) : undefined;
				if (saltImport && saltRid && !blob) return conjureErrorResponse("NOT_FOUND");
				const converted = await convertWorkbook(blob?.bytes ?? await req.arrayBuffer());
				if ("errorName" in converted)
					return json(
						{ errorCode: "INVALID_ARGUMENT", errorName: converted.errorName },
						{ status: converted.status },
					);
				const rid = create(name, parent);
				const resource = byRid(rid);
				if (resource) {
					resource.markings = [...new Set([...(saltRid ? byRid(saltRid)?.markings ?? [] : []), ...url.searchParams.getAll("markings")])];
					scheduleFlush();
				}
				await fillFromWorkbook(rid, converted.sheets);
				return json({
					documentRid: rid,
					rid,
					totalSheets: converted.sheets.length,
				});
			}
			if (parent) await assertAccess(parent, WRITE);
			const rid = create(name, parent);
			return json({ documentRid: rid, rid, totalSheets: 1 });
		}

		if (rest === "/syncs" && method === "GET")
			return json({ syncs: await listSyncs() });

		if (rest === "/syncs/start" && method === "POST") {
			const request = (await body()) ?? {};
			const requested = Array.isArray(request.datasets)
				? request.datasets
				: request.datasetRid
					? [{ datasetRid: request.datasetRid, branchId: request.branchId }]
					: [];
			const permitted: { datasetRid?: string; branchId?: string }[] = [];
			const denied: { datasetRid: string; branchId: string; errorMessage: string }[] = [];
			for (const entry of requested) {
				const datasetRid = String(entry?.datasetRid ?? "");
				if (datasetRid && !(await authorize(datasetRid, READ)).allowed)
					denied.push({ datasetRid, branchId: entry?.branchId || "master", errorMessage: `Dataset not found: ${datasetRid}` });
				else permitted.push(entry);
			}
			const started = startSyncing({ datasets: permitted });
			return json({ ...started, failedSyncs: [...denied, ...started.failedSyncs] });
		}

		const syncMatch = rest.match(
			/^\/syncs\/(stop|trigger-sync)\/dataset\/([^/]+)\/branch\/([^/]+)$/,
		);
		if (syncMatch && method === "DELETE") {
			const [, action, datasetRid, branchId] =
				syncMatch.map(decodeURIComponent);
			await assertAccess(datasetRid, READ);
			if (action === "stop") stopSyncing(datasetRid, branchId);
			else triggerSync(datasetRid, branchId);
			return json({});
		}

		const objectSession = rest.match(/^\/objects\/([^/]+)\/sources\/(force-update|update)$/);
		if (objectSession && method === "POST")
			return updateObjectSession(decodeURIComponent(objectSession[1]), objectSession[2] === "force-update");

		if (
			rest === "/documents" ||
			rest === "/documents/create" ||
			rest === "/create"
		) {
			if (method !== "POST") return undefined;
			const b = await body();
			const parentRid = b?.parent ?? b?.parentRid;
			if (typeof parentRid === "string") await assertAccess(parentRid, WRITE);
			const rid = create(b?.name ?? "Untitled sheet", parentRid);
			const doc = documents.get(rid);
			return doc ? json(view(doc)) : notFound(rid);
		}

		const docMatch = rest.match(
			/^\/(?:documents|get-document-by-rid)\/([^/]+)(\/.*)?$/,
		);
		if (docMatch) {
			const rid = decodeURIComponent(docMatch[1]);
			const doc = documents.get(rid);
			if (!doc) return notFound(rid);
			if (method === "GET" && !docMatch[2]) {
				await assertAccess(rid, READ);
				return json(view(doc));
			}
			if (method === "DELETE" && !docMatch[2]) {
				await assertAccess(rid, WRITE);
				documents.delete(rid);
				await saving.get(doc)?.catch(() => undefined);
				await pg`delete from kv where namespace = 'fusion' and key = ${rid}`;
				const i = resources.findIndex((r) => r.rid === rid);
				if (i >= 0) resources.splice(i, 1);
				return json({});
			}
			return undefined;
		}

		if (rest === "/get-document-by-rid" && method === "POST") {
			const b = await body();
			const rid = b?.rid ?? b?.documentRid ?? "";
			const doc = documents.get(rid);
			if (!doc) return notFound(rid);
			await assertAccess(rid, READ);
			return json(view(doc));
		}

		return undefined;
	},
} satisfies Service;

type ResultRequest = {
	rows: string[];
	cols: string[];
	viewportVersions: RequestedVersions[];
	otherVersions: RequestedVersions[];
};

type RequestedVersions = {
	documentRevision?: number | null;
	versions: Record<string, Record<string, Record<string, number>>>;
};

const evaluateRequest = async (rid: string, request: ResultRequest) => {
	const doc = documents.get(rid);
	const lib = await loadLibrary();
	if (!doc || !lib) return undefined;
	doc.library ??= fromJson(lib, doc.state);
	const results = await Promise.all(
		[...request.viewportVersions, ...request.otherVersions].map(
			async (requested) => {
				const snapshot =
					requested.documentRevision == null
						? undefined
						: doc.snapshots[String(requested.documentRevision)];
				if (requested.documentRevision != null && !snapshot) return undefined;
				const state = snapshot ? fromJson(lib, snapshot.object) : doc.library;
				if (!state) return undefined;
				const context = newContext(state);
				const bySheet: Record<
					string,
					Record<string, Record<string, unknown>>
				> = Object.create(null);
				for (const [sheetId, rows] of Object.entries(requested.versions))
					for (const [rowIndex, cols] of Object.entries(rows))
						for (const [colIndex, version] of Object.entries(cols)) {
							const result = await evaluateCell(
								state,
								sheetId,
								request.rows[Number(rowIndex)],
								request.cols[Number(colIndex)],
								context,
							);
							bySheet[sheetId] ??= Object.create(null);
							bySheet[sheetId][rowIndex] ??= Object.create(null);
							bySheet[sheetId][rowIndex][colIndex] = { result, version };
						}
				return {
					...(requested.documentRevision == null
						? {}
						: { documentRevision: requested.documentRevision }),
					results: bySheet,
				};
			},
		),
	);
	return {
		shrinkwrapVersion: 0,
		results: results.filter((entry) => entry !== undefined),
		rows: request.rows,
		cols: request.cols,
	};
};

type FusionSocketData = {
	fusionRid: string;
	connectionId: string;
	username: string;
	user?: CurrentUser;
};

type FusionSocket = ServerWebSocket<FusionSocketData>;

type FusionSelection = { sheetId: string; row?: string; col?: string };

const fusionPeers = new Map<
	string,
	Map<FusionSocket, FusionSelection | undefined>
>();

const fusionBroadcast = (
	socket: FusionSocket,
	message: unknown,
	includeSelf = false,
) => {
	const text = JSON.stringify(message);
	for (const peer of fusionPeers.get(socket.data.fusionRid)?.keys() ?? [])
		if (includeSelf || peer !== socket) peer.send(text);
};

const selectionGossip = (
	socket: FusionSocket,
	selection: FusionSelection | undefined,
) => ({
	type: "gossip",
	gossip: {
		type: "otherSelection",
		otherSelection: {
			connectionId: socket.data.connectionId,
			selection: selection && {
				username: socket.data.username,
				selection,
			},
		},
	},
});

export const fusionSocket = {
	open(socket: FusionSocket) {
		const resource = byRid(socket.data.fusionRid);
		if (!resource) {
			socket.close(1008, "Document not found");
			return;
		}
		const peers =
			fusionPeers.get(socket.data.fusionRid) ??
			new Map<FusionSocket, FusionSelection | undefined>();
		fusionPeers.set(socket.data.fusionRid, peers);
		const otherSelections = Object.fromEntries(
			[...peers]
				.filter(([, selection]) => selection)
				.map(([peer, selection]) => [
					peer.data.connectionId,
					{ username: peer.data.username, selection },
				]),
		);
		peers.set(socket, undefined);
		socket.send(
			JSON.stringify({
				type: "initialState",
				initialState: {
					name: resource.name,
					version: "test",
					favorite: false,
					canEdit: true,
					canDownloadViaUi: false,
					otherSelections,
				},
			}),
		);
		socket.send(
			JSON.stringify({
				type: "setResult",
				setResult: { shrinkwrapVersion: 0, results: [], rows: [], cols: [] },
			}),
		);
	},
	message(socket: FusionSocket, message: string | Buffer) {
		return userContext.run(socket.data.user ?? currentUser(), () => handleSocketMessage(socket, message));
	},
	close(socket: FusionSocket) {
		const peers = fusionPeers.get(socket.data.fusionRid);
		if (!peers?.has(socket)) return;
		const hadSelection = peers.get(socket) !== undefined;
		peers.delete(socket);
		if (hadSelection) fusionBroadcast(socket, selectionGossip(socket, undefined));
		if (!peers.size) fusionPeers.delete(socket.data.fusionRid);
	},
};

const handleSocketMessage = async (socket: FusionSocket, message: string | Buffer) => {
	let data: {
		type?: string;
		setName?: { name?: string };
		setSelection?: { selection?: FusionSelection | null };
		getResult?: ResultRequest;
	};
	try {
		data = JSON.parse(String(message));
	} catch {
		return;
	}
	const resource = byRid(socket.data.fusionRid);
	if (!resource) return;
	if (data.type === "getResult" && data.getResult) {
		if (!(await authorize(socket.data.fusionRid, READ)).allowed) return;
		const reply = await evaluateRequest(
			socket.data.fusionRid,
			data.getResult,
		);
		if (reply)
			socket.send(JSON.stringify({ type: "setResult", setResult: reply }));
		return;
	}
	if (data.type === "setSelection") {
		const peers = fusionPeers.get(socket.data.fusionRid);
		if (!peers?.has(socket)) return;
		const selection =
			typeof data.setSelection?.selection?.sheetId === "string"
				? data.setSelection.selection
				: undefined;
		peers.set(socket, selection);
		fusionBroadcast(socket, selectionGossip(socket, selection));
		return;
	}
	if (data.type === "setName" && typeof data.setName?.name === "string") {
		if (!(await authorize(socket.data.fusionRid, WRITE)).allowed) return;
		resource.name = data.setName.name;
		resource.updatedAt = now();
		fusionBroadcast(
			socket,
			{
				type: "gossip",
				gossip: { type: "setName", setName: { name: resource.name } },
			},
			true,
		);
	}
};

export const fusionSocketData = (path: string) => ({
	fusionRid: path.slice("/fusion/ws/".length),
	connectionId: crypto.randomUUID(),
	username: currentUser().displayName || currentUser().username,
	user: currentUser(),
	...fusionSocket,
});

export default svc;

onDemoPurge(() => documents.delete("ri.fusion.main.document.welcome"));

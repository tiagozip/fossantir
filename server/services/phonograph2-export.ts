import { printable, writeXlsx } from "../lib/xlsx-writer";
import { json, type Service } from "../router";
import {
	countExportObjects,
	exportLimit,
	exportObjectSetTables,
	temporaryObjectSet,
} from "./object-set-service";

const prefix = "/phonograph2-export/api";
const xlsx =
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const error = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters = {},
) =>
	json(
		{ errorCode, errorName, errorInstanceId: crypto.randomUUID(), parameters },
		{ status },
	);

const sheetName = (name: string, used: Set<string>) => {
	const base =
		printable(name)
			.replace(/[:*?[\]\\/]/g, "")
			.trim()
			.replace(/^'+|'+$/g, "") || "Sheet";
	let candidate = base.slice(0, 31);
	let n = 1;
	while (
		used.has(candidate.toLowerCase()) ||
		candidate.toLowerCase() === "history"
	) {
		n++;
		const suffix = ` (${n})`;
		candidate = base.slice(0, 31 - suffix.length) + suffix;
	}
	used.add(candidate.toLowerCase());
	return candidate;
};

type SheetSpec = {
	displayName?: string;
	objectTypeIds?: string[];
	headers?: string[];
};
type Body = Record<string, unknown> & {
	temporaryObjectSetRid?: string;
	objectSet?: unknown;
	columnOrder?: Record<string, unknown[]>;
	sort?: unknown[];
	objectTypeHandling?: {
		type?: string;
		multiplePerSheet?: { sheets?: SheetSpec[] };
	};
};

const resolveSet = (body: Body) => {
	const rid = body.temporaryObjectSetRid;
	if (typeof rid === "string") {
		const found = temporaryObjectSet(rid);
		return found === undefined ? undefined : { objectSet: found };
	}
	if (body.objectSet) return { objectSet: body.objectSet };
	return undefined;
};

const exportToExcel = async (body: Body) => {
	const resolved = resolveSet(body);
	if (!resolved)
		return error(404, "NOT_FOUND", "Default:NotFound");
	const { tables, total } = await exportObjectSetTables(
		resolved.objectSet,
		body.columnOrder ?? undefined,
		Array.isArray(body.sort) ? body.sort : undefined,
	);
	if (total > exportLimit)
		return error(
			400,
			"INVALID_ARGUMENT",
			"Phonograph2Export:ExportObjectsLimitExceeded",
			{ maximumExportCountLimit: String(exportLimit) },
		);
	const used = new Set<string>();
	const handling = body.objectTypeHandling;
	const sheetSpecs: SheetSpec[] | undefined =
		handling?.type === "multiplePerSheet"
			? handling.multiplePerSheet?.sheets
			: undefined;
	const sheets = tables.map((table) => {
		const spec = sheetSpecs?.find((sheet) =>
			(sheet.objectTypeIds ?? []).includes(table.typeId),
		);
		const headers: string[] =
			Array.isArray(spec?.headers) &&
			spec.headers.length === table.columns.length
				? spec.headers
				: table.columns.map((column) => column.displayName);
		return {
			name: sheetName(spec?.displayName ?? table.displayName, used),
			rows: [headers, ...table.rows],
		};
	});
	return new Response(writeXlsx(sheets), {
		headers: {
			"content-type": xlsx,
			"cache-control": "no-store",
			"content-disposition": 'attachment; filename="export.xlsx"',
		},
	});
};

const svc: Service = {
	name: "phonograph2-export",
	prefix,
	handle: async ({ path, method, body }) => {
		if (method !== "POST") return undefined;
		const rest = path.slice(prefix.length);
		const request: Body = (await body()) ?? {};
		if (
			rest === "/check-export-object-set" ||
			rest === "/check-export-object-set-v2"
		) {
			const resolved = resolveSet(request);
			if (!resolved) return error(404, "NOT_FOUND", "Default:NotFound");
			const total = await countExportObjects(resolved.objectSet);
			if (total > exportLimit)
				return error(400, "INVALID_ARGUMENT", "Phonograph2Export:ExportObjectsLimitExceeded", { maximumExportCountLimit: String(exportLimit) });
			return new Response(null, { status: 204 });
		}
		if (
			rest === "/export-object-set-to-excel" ||
			rest === "/export-object-set-to-excel-v2"
		)
			return exportToExcel(request);
		return undefined;
	},
};

export default svc;

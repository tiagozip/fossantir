import { kvGet, kvSet, pg } from "../db";
import { conjureErrorResponse } from "../lib/conjure";
import { currentUser, LEGACY_USER_ID } from "../lib/current-user";
import { json, type Handler } from "../router";

type Sheet = { sheetId: string; name: string; [key: string]: unknown };
type Workbook = { rid: string; documentName: string; sheets: Sheet[]; sources: unknown; autosaved: boolean; [key: string]: unknown };
const namespace = "fusion-workbook-v1";
const load = (rid: string) => kvGet<Workbook>(namespace, rid);
const owns = (workbook: Workbook) => currentUser().isAdmin || (workbook.createdBy ?? LEGACY_USER_ID) === currentUser().id;
const denied = () => conjureErrorResponse("PERMISSION_DENIED", "WorkbookServiceV1:PermissionDenied");
const error = (rid: string) => json({ errorCode: "NOT_FOUND", errorName: "WorkbookServiceV1:DocumentNotFound", errorInstanceId: crypto.randomUUID(), parameters: { documentRid: rid } }, { status: 404 });
const sheetIds = (input: Record<string, unknown>) => (Array.isArray(input.sheetIds) ? input.sheetIds : Array.isArray(input.sheets) ? input.sheets : input.sheetId ? [input.sheetId] : []).map((item: unknown) => typeof item === "string" ? item : (item as { sheetId?: string })?.sheetId).filter((id: unknown): id is string => typeof id === "string");

export const workbookV1Route: Handler = async ({ path, method, body }) => {
	const rest = path.slice("/ai-fde/api".length);
	if (!rest.startsWith("/workbook/v1/")) return undefined;
	const parts = rest.slice("/workbook/v1/".length).split("/").map(decodeURIComponent);
	if (method === "POST" && parts[0] === "create" || method === "POST" && parts[0] === "create-autosaved") {
		const input = ((await body()) ?? {}) as Record<string, unknown>;
		const rid = `ri.fusion.main.document.${crypto.randomUUID()}`;
		const workbook: Workbook = { ...input, rid, documentName: String(input.documentName ?? input.name ?? "Untitled workbook"), sheets: [], sources: input.sources ?? [], autosaved: parts[0] === "create-autosaved", createdBy: currentUser().id };
		await kvSet(namespace, rid, workbook);
		return json(rid);
	}
	if (method === "POST" && (parts[0] === "duplicate" || parts[0] === "duplicateV2")) {
		const input = parts[0] === "duplicateV2" ? ((await body()) ?? {}) as Record<string, unknown> : {};
		const sourceRid = String(parts[1] ?? input.documentRid ?? input.sourceDocumentRid ?? "");
		const source = await load(sourceRid);
		if (!source) return error(sourceRid);
		if (!owns(source)) return denied();
		const rid = `ri.fusion.main.document.${crypto.randomUUID()}`;
		await kvSet(namespace, rid, { ...source, ...input, rid, documentName: String(input.documentName ?? source.documentName), sheets: structuredClone(source.sheets), createdBy: currentUser().id });
		return json(rid);
	}
	if (parts[0] === "delete" && method === "DELETE") {
		const rid = parts[1];
		const existing = await load(rid);
		if (!existing) return error(rid);
		if (!owns(existing)) return denied();
		await pg`delete from kv where namespace = ${namespace} and key = ${rid}`;
		return json({});
	}
	const rid = parts[0];
	const workbook = await load(rid);
	if (!workbook) return error(rid);
	if (!owns(workbook)) return denied();
	if (method === "GET" && parts[1] === "sheets" && parts.length === 2) return json({ sheets: workbook.sheets });
	if (method === "POST" && parts[1] === "sheets" && parts[2] === "create") {
		const input = ((await body()) ?? {}) as Record<string, unknown>;
		const sheetId = crypto.randomUUID();
		workbook.sheets.push({ ...input, sheetId, name: String(input.name ?? input.sheetName ?? `Sheet ${workbook.sheets.length + 1}`) });
		await kvSet(namespace, rid, workbook);
		return json({ sheetId });
	}
	if (method === "POST" && parts[1] === "sheets" && parts[2] === "rename") {
		const input = ((await body()) ?? {}) as Record<string, unknown>;
		const renames = Array.isArray(input.renames) ? input.renames : Array.isArray(input.sheets) ? input.sheets : [input];
		for (const entry of renames as Record<string, unknown>[]) {
			const sheet = workbook.sheets.find((item) => item.sheetId === (entry.sheetId ?? entry.id));
			if (sheet && typeof (entry.name ?? entry.newName) === "string") sheet.name = String(entry.name ?? entry.newName);
		}
		await kvSet(namespace, rid, workbook);
		return json({});
	}
	if (method === "DELETE" && parts[1] === "sheets") {
		const ids = parts[2] === "delete" ? sheetIds(((await body()) ?? {}) as Record<string, unknown>) : [parts[2]];
		workbook.sheets = workbook.sheets.filter((sheet) => !ids.includes(sheet.sheetId));
		await kvSet(namespace, rid, workbook);
		return json({});
	}
	if (method === "POST" && parts[1] === "sources" && parts[2] === "update") {
		const input = await body();
		if (input != null) workbook.sources = input;
		await kvSet(namespace, rid, workbook);
		return json({});
	}
	return undefined;
};

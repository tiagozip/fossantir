import { objectStoreEdits } from "./object-store";
import { assertPlanReadable } from "./access";
import { objectTypeDefs, resources } from "./store";
import { scan } from "../query/plan";
import { editLog } from "../services/edits";
import { objectSetDefinitionOf, objectSetPlans } from "../services/object-set-service";
import { duckdb } from "../query/connections";
import { quoteIdent, quoteString, translate } from "../query/sql";

type Request = {
	objectRid?: string;
	objectTypeRid?: string;
	objectSetRids?: string[];
	owningRid?: string;
	branchRid?: string;
	pageSize?: number;
	pageToken?: string;
	filters?: Record<string, { type: string; from?: { source: string }; to?: { target: string }; fullTransition?: { source: string; target: string } }>;
	sort?: { type: string };
	editsFilters?: { actionTypeRids?: string[]; actionRids?: string[] };
};

const page = <T>(values: T[], request: Request) => {
	const size = Math.max(1, Math.min(100, Math.floor(request.pageSize ?? 10)));
	const offset = Math.max(0, Number.parseInt(request.pageToken ?? "0", 10) || 0);
	return { values: values.slice(offset, offset + size), pageToken: offset + size < values.length ? String(offset + size) : null };
};

const histories = async (request: Request) => {
	const object = request.objectRid?.match(/^ri\.phonograph2-objects\.main\.object\.([^.]+)\.(.+)$/);
	const typeId = object?.[1] ?? request.objectTypeRid?.replace(/^ri\.ontology\.main\.object-type\./, "");
	if (!typeId) return [];
	const datasetRid = objectTypeDefs.find((item) => item.id === typeId || item.rid === request.objectTypeRid)?.datasetRid ?? resources.find((item) => item.type === "dataset" && item.name === typeId)?.rid;
	if (!datasetRid) return [];
	await assertPlanReadable(scan(datasetRid));
	if (request.branchRid && request.branchRid !== "master") return [];
	const primaryKey = object ? decodeURIComponent(object[2]) : undefined;
	const rows = await objectStoreEdits(typeId, 10000);
	const matches = rows.filter((row) => !primaryKey || row.primary_key === primaryKey).map((row) => {
		const rid = `ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(row.primary_key)}`;
		const logged = row.action_rid ? editLog.findLast((entry) => entry.entry.actionRid === row.action_rid && entry.entry.edit.objectRid === rid) : undefined;
		return { row, typeId, rid, logged };
	}).filter(({ row, logged }) => {
		if (request.owningRid && (logged?.owningRid ?? logged?.entry.owningRid) !== request.owningRid) return false;
		if (request.editsFilters?.actionRids && (!row.action_rid || !request.editsFilters.actionRids.includes(row.action_rid))) return false;
		if (request.editsFilters?.actionTypeRids && (!logged?.entry.actionTypeRid || !request.editsFilters.actionTypeRids.includes(logged.entry.actionTypeRid))) return false;
		return true;
	});
	return request.sort?.type === "oldestFirst" ? matches.reverse() : matches;
};

const member = async (setRid: string, typeId: string, snapshot: Record<string, string> | null) => {
	if (!snapshot) return false;
	const definition = objectSetDefinitionOf(setRid);
	if (!definition) return false;
	const candidate = objectSetPlans(definition).find(({ t }) => t.id === typeId);
	if (!candidate?.t.fields.length) return false;
	await assertPlanReadable(candidate.plan);
	const columns = candidate.t.fields.map((field) => {
		const value = snapshot[field.name];
		const literal = value === undefined || value === null ? "NULL" : quoteString("duckdb", value);
		const type = ["INTEGER", "LONG", "SHORT", "DOUBLE", "FLOAT", "DECIMAL"].includes(field.type) ? "DOUBLE" : field.type === "BOOLEAN" ? "BOOLEAN" : "VARCHAR";
		return `TRY_CAST(${literal} AS ${type}) AS ${quoteIdent("duckdb", field.name)}`;
	});
	try {
		const translated = translate(candidate.plan, "duckdb", (dataset) => {
			if (dataset !== candidate.t.datasetRid) throw new Error("Historical link traversal is not supported");
			return `(SELECT ${columns.join(", ")}) AS history`;
		});
		const result = await duckdb(translated.sql, translated.params as unknown[]);
		return result.rows.length > 0;
	} catch {
		return false;
	}
};

export const analyzeObjectEdits = async (request: Request) => {
	const selected = page(await histories(request), request);
	const analyzedEdits = await Promise.all(selected.values.map(async ({ row, typeId, logged }) => {
		const states = await Promise.all((request.objectSetRids ?? []).map(async (rid) => ({ rid, before: await member(rid, typeId, row.before), after: await member(rid, typeId, row.after) })));
		return {
			edit: { objectEdit: logged?.entry ?? { actionRid: row.action_rid, editsVersion: String(row.seq), edit: { type: row.kind, properties: row.after ?? row.before }, attribution: { timestamp: row.applied_at.toISOString(), user: null } } },
			previousObjectStates: states.filter((state) => state.before).map((state) => state.rid),
			nextObjectStates: states.filter((state) => state.after).map((state) => state.rid),
		};
	}));
	return { analyzedEdits, pageToken: selected.pageToken };
};

export const discoverTransitions = async (request: Request) => {
	const rows = await histories(request);
	const discoveredTransitions: Record<string, unknown> = {};
	for (const [key, filter] of Object.entries(request.filters ?? {})) {
		const source = filter.type === "from" ? filter.from?.source : filter.fullTransition?.source;
		const target = filter.type === "to" ? filter.to?.target : filter.fullTransition?.target;
		if (!source && !target) continue;
		const matches = [];
		for (const item of rows) {
			if (source && !await member(source, item.typeId, item.row.before)) continue;
			if (target && !await member(target, item.typeId, item.row.after)) continue;
			if (source && !target && await member(source, item.typeId, item.row.after)) continue;
			if (target && !source && await member(target, item.typeId, item.row.before)) continue;
			matches.push(item);
		}
		const selected = page(matches, request);
		discoveredTransitions[key] = {
			transitionDetails: selected.values.map(({ row, logged }) => ({ actionRid: row.action_rid, actionTypeRid: logged?.entry.actionTypeRid ?? null, owningRid: logged?.owningRid ?? logged?.entry.owningRid ?? null })),
			primaryKeysInTransition: selected.values.map(({ row }) => row.primary_key),
			actionTypes: Object.fromEntries(selected.values.flatMap(({ logged }) => logged?.entry.actionTypeRid ? [[logged.entry.actionTypeRid, { rid: logged.entry.actionTypeRid }]] : [])),
			owningRids: Object.fromEntries(selected.values.flatMap(({ logged }) => { const rid = logged?.owningRid ?? logged?.entry.owningRid; return rid ? [[rid, { rid }]] : []; })),
			pageToken: selected.pageToken,
		};
	}
	return { discoveredTransitions };
};

import { kvGet, kvSet } from "../db";
import { assertAccess, requireWrite } from "../lib/access";
import { csvRecords } from "../lib/dataset-records";
import { commitCsv, toCsv } from "../lib/dataset-write";
import { emitObjectEdit } from "../lib/object-changes";
import { branches, byRid, type Field, files, flush, me, objectTypeDefs, resources, schemaOf, transactions } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Row = Record<string, unknown>;
type Schema = { fieldSchemaList: Field[]; customMetadata?: Row };
type View = { rid: string; branch: string; schema?: Schema; rows: Row[] };
type Source = { rid: string; folderRid?: string; activeView?: string; views: Record<string, View>; objectTypes: string[] };
type State = Record<string, Source>;
const namespace = "direct-write";
const prefix = "/objects-data-funnel/api/direct/write";
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const error = (name: string, status = 404) => json({ errorCode: status === 400 ? "INVALID_ARGUMENT" : status === 409 ? "CONFLICT" : "NOT_FOUND", errorName: `DirectWriteService:${name}` }, status);
const allocate = (state: State) => {
	const rid = `ri.ontology.main.direct-source.${crypto.randomUUID()}`;
	state[rid] = { rid, views: {}, objectTypes: [] };
	return rid;
};
const validSchema = (value: unknown): value is Schema => {
	const fields = record(value).fieldSchemaList;
	return Array.isArray(fields) && fields.every((field) => typeof field?.name === "string" && typeof field?.type === "string") && new Set(fields.map((field) => field.name)).size === fields.length;
};
const newView = (source: Source, input: Record<string, unknown>) => {
	const rid = `ri.ontology.main.direct-source-view.${crypto.randomUUID()}`;
	const previous = typeof input.copyFromViewRid === "string" ? source.views[input.copyFromViewRid] : undefined;
	const view: View = { rid, branch: String(input.branch ?? "master"), rows: structuredClone(previous?.rows ?? []), schema: validSchema(input.schema) ? input.schema : previous?.schema };
	source.views[rid] = view;
	source.activeView ??= rid;
	return view;
};
const typePrefix = "ri.ontology.main.object-type.";
const objectDef = (rid: string) =>
	objectTypeDefs.find((item) => item.rid === rid) ??
	(() => {
		if (!rid.startsWith(typePrefix)) return undefined;
		const id = rid.slice(typePrefix.length);
		const dataset = resources.find((item) => item.type === "dataset" && item.name === id);
		const fields = dataset ? schemaOf(dataset.rid)?.fields ?? [] : [];
		return dataset && fields.length ? { id, rid, datasetRid: dataset.rid, primaryKey: fields[0].name, titleProperty: null, displayName: id, pluralDisplayName: id, properties: fields } : undefined;
	})();
const publish = async (source: Source, view: View, objectTypeRid: string) => {
	const def = objectDef(objectTypeRid);
	if (!def) return;
	const fields = view.schema?.fieldSchemaList ?? schemaOf(def.datasetRid)?.fields ?? def.properties;
	const onBranch = new Set(transactions.filter((item) => item.datasetRid === def.datasetRid && item.branchId === view.branch).map((item) => item.rid));
	const replaced = files.filter((file) => file.datasetRid === def.datasetRid && onBranch.has(file.transactionRid));
	const before = replaced.filter((file) => file.path.endsWith(".csv")).flatMap((file) => csvRecords(file.content));
	for (const file of replaced) files.splice(files.indexOf(file), 1);
	if (!branches.some((item) => item.datasetRid === def.datasetRid && item.id === view.branch))
		branches.push({ id: view.branch, rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, datasetRid: def.datasetRid, parentBranchId: "master", createdAt: new Date().toISOString() });
	commitCsv(def.datasetRid, view.branch, "SNAPSHOT", toCsv(fields.map((field) => field.name), view.rows.map((row) => fields.map((field) => row[field.name]))), fields);
	await flush();
	if (view.branch !== "master") return;
	for (const row of view.rows) {
		const primaryKey = String(row[def.primaryKey]);
		const old = before.find((item) => item[def.primaryKey] === primaryKey) ?? null;
		await emitObjectEdit({ kind: old ? "modify" : "create", typeId: def.id, typeRid: def.rid, primaryKey, primaryKeyField: def.primaryKey, objectRid: `ri.phonograph2-objects.main.object.${def.id}.${encodeURIComponent(primaryKey)}`, before: old, after: Object.fromEntries(Object.entries(row).map(([name, value]) => [name, String(value ?? "")])), origin: [source.rid] });
	}
	for (const row of before.filter((item) => !view.rows.some((next) => String(next[def.primaryKey]) === item[def.primaryKey])))
		await emitObjectEdit({ kind: "delete", typeId: def.id, typeRid: def.rid, primaryKey: row[def.primaryKey], primaryKeyField: def.primaryKey, objectRid: `ri.phonograph2-objects.main.object.${def.id}.${encodeURIComponent(row[def.primaryKey])}`, before: row, after: null, origin: [source.rid] });
};

const handle = async (ctx: Ctx) => {
	const parts = ctx.path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
	const input = ctx.method === "GET" ? {} : record(await ctx.body());
	const state = await kvGet<State>(namespace, "sources") ?? {};
	const save = () => kvSet(namespace, "sources", state);
	if (parts.length === 1 && ctx.method === "POST") {
		if (parts[0] === "allocate-direct-source-rid") {
			const directSourceRid = allocate(state);
			await save();
			return json({ directSourceRid });
		}
		if (parts[0] === "batch-allocate-direct-source-rids") {
			const count = Number(input.count ?? input.numRids);
			if (!Number.isSafeInteger(count) || count < 1 || count > 1000) return error("InvalidAllocationCount", 400);
			const directSourceRids = Array.from({ length: count }, () => allocate(state));
			await save();
			return json({ directSourceRids });
		}
		if (parts[0] === "bulk-get-object-types") {
			if (!Array.isArray(input.directSourceRids)) return error("InvalidDirectSourceRids", 400);
			const resolvedDirectSources: Record<string, unknown> = {};
			for (const rid of input.directSourceRids) {
				const source = state[rid];
				if (!source?.folderRid) continue;
				await assertAccess(rid);
				resolvedDirectSources[rid] = source.objectTypes.map((objectTypeRid) => ({ objectTypeRid, branch: "master" }));
			}
			return json({ resolvedDirectSources });
		}
	}
	if (ctx.method === "POST" && /^create-direct-source(?:-v2)?$/.test(parts[1] ?? "") && (parts.length === 2 || parts.length === 3)) {
		const folder = byRid(parts[0]);
		if (!folder || !["compass-folder", "compass-project"].includes(folder.type)) return error("FolderNotFound");
		await requireWrite(folder.rid);
		const rid = parts[2] ?? allocate(state);
		const source = Object.hasOwn(state, rid) ? state[rid] : undefined;
		if (!source) return error("DirectSourceNotAllocated");
		if (source.folderRid) return error("DirectSourceAlreadyExists", 409);
		if (input.schema !== undefined && !validSchema(input.schema)) return error("InvalidSchema", 400);
		source.folderRid = folder.rid;
		const view = newView(source, input);
		const date = new Date().toISOString();
		resources.push({ rid, name: String(input.name ?? rid), type: "dataset", parent: folder.rid, createdBy: me.id, createdAt: date, updatedAt: date });
		branches.push({ id: "master", rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, datasetRid: rid, parentBranchId: null, createdAt: date });
		await flush();
		await save();
		return json({ directSourceRid: rid, directSourceViewRid: view.rid });
	}
	if (parts.length === 2 && parts[1] === "get-direct-source-views" && ctx.method === "GET") {
		const def = objectDef(parts[0]);
		if (!def) return error("ObjectTypeNotFound");
		await assertAccess(def.datasetRid);
		const branch = ctx.url.searchParams.get("branch") ?? "master";
		const sources = Object.values(state).filter((source) => source.objectTypes.includes(parts[0]));
		const directSourceViews = Object.fromEntries(sources.flatMap((source) => {
			const view = source.activeView ? source.views[source.activeView] : undefined;
			return view?.branch === branch ? [[source.rid, view.rid]] : [];
		}));
		const replacement = Object.fromEntries(sources.flatMap((source) => Object.values(source.views).filter((view) => view.rid !== source.activeView && view.branch === branch).map((view) => [source.rid, view.rid])));
		return json({ activeDirectSourceView: { directSourceViews }, replacementDirectSourceView: Object.keys(replacement).length ? { directSourceViews: replacement } : null });
	}
	if (parts.length === 3 && parts[0] === "views" && parts[2] === "schema" && ctx.method === "PUT") {
		const source = Object.values(state).find((item) => item.views[parts[1]]);
		if (!source) return error("DirectSourceViewNotFound");
		await requireWrite(source.rid);
		const schema = input.schema ?? input;
		if (!validSchema(schema)) return error("InvalidSchema", 400);
		source.views[parts[1]].schema = schema;
		await save();
		return json(schema);
	}
	const source = state[parts[0]];
	if (parts.length === 2 && ["declared-schema", "schema"].includes(parts[1]) && ctx.method === "GET") {
		if (!source?.folderRid) return undefined;
		await assertAccess(source.rid);
		const schema = source.activeView ? source.views[source.activeView]?.schema : undefined;
		return schema ? json(schema) : error("SchemaNotDeclared");
	}
	if (parts.length === 2 && parts[1] === "create-direct-source-view" && ctx.method === "POST") {
		if (!source?.folderRid) return error("DirectSourceNotFound");
		await requireWrite(source.rid);
		if (typeof input.copyFromViewRid === "string" && !source.views[input.copyFromViewRid]) return error("DirectSourceViewNotFound");
		if (input.schema !== undefined && !validSchema(input.schema)) return error("InvalidSchema", 400);
		const view = newView(source, input);
		await save();
		return json({ directSourceViewRid: view.rid });
	}
	if (parts.length === 3 && parts[2] === "promote" && ctx.method === "POST") {
		if (!source?.folderRid) return error("DirectSourceNotFound");
		await requireWrite(source.rid);
		const view = source.views[parts[1]];
		if (!view) return error("DirectSourceViewNotFound");
		for (const rid of source.objectTypes) {
			const def = objectDef(rid);
			if (def) await requireWrite(def.datasetRid);
		}
		for (const rid of source.objectTypes) await publish(source, view, rid);
		source.activeView = view.rid;
		await save();
		return json({ directSourceViewRid: view.rid });
	}
	if ((parts.length === 2 || parts.length === 3) && ctx.method === "POST") {
		const def = objectDef(parts[0]);
		if (!def) return error("ObjectTypeNotFound");
		const target = state[parts[1]];
		if (!target?.folderRid) return error("DirectSourceNotFound");
		await requireWrite(target.rid);
		await requireWrite(def.datasetRid);
		const view = target.views[parts[2] ?? target.activeView ?? ""];
		if (!view) return error("DirectSourceViewNotFound");
		const rows = input.rows ?? input.objects;
		const deletes = input.deletedPrimaryKeys ?? [];
		if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== "object" || Array.isArray(row) || row[def.primaryKey] == null) || !Array.isArray(deletes)) return error("InvalidObjects", 400);
		if (new Set(rows.map((row) => String(row[def.primaryKey]))).size !== rows.length) return error("DuplicatePrimaryKey", 400);
		const merged = new Map(view.rows.map((row) => [String(row[def.primaryKey]), row]));
		for (const row of rows) merged.set(String(row[def.primaryKey]), row);
		for (const key of deletes) merged.delete(String(key));
		view.rows = [...merged.values()];
		view.schema ??= { fieldSchemaList: def.properties, customMetadata: {} };
		if (!target.objectTypes.includes(def.rid)) target.objectTypes.push(def.rid);
		if (view.rid === target.activeView) await publish(target, view, def.rid);
		await save();
		return json({ objectsWritten: rows.length, objectsDeleted: deletes.length, totalObjects: view.rows.length });
	}
	return undefined;
};

export default {
	name: "direct-write",
	prefix,
	handle,
} satisfies Service;

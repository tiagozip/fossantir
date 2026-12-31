import { kvGet, kvSet } from "../db";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { decodeRaster, encodePng } from "../lib/raster";
import { type Ctx, json, type Service } from "../router";

type Entry = Record<string, unknown>;
type Metadata = { apiName?: string; displayName: string; description?: string };
type SymbolVersion = { version: string; logic: Entry };
type ManagedType = { createdBy?: string; id: string; rid: string; metadata: Metadata; parentRid?: unknown; versions: SymbolVersion[] };
type SymbolExample = { id: string; revision: number; definition: unknown; symbolType: string };
type SymbolFile = { id: string; symbolType: unknown; usage: unknown; content: string };

const namespace = "map-symbols";
const types = new Map<string, ManagedType>(Object.entries((await kvGet<Record<string, ManagedType>>(namespace, "types")) ?? {}));
const examples = new Map<string, SymbolExample>(Object.entries((await kvGet<Record<string, SymbolExample>>(namespace, "examples")) ?? {}));
const files = new Map<string, SymbolFile>(Object.entries((await kvGet<Record<string, SymbolFile>>(namespace, "files")) ?? {}));
const persist = <T>(key: string, map: Map<string, T>) => kvSet(namespace, key, Object.fromEntries(map));
const isRecord = (value: unknown): value is Entry => !!value && typeof value === "object" && !Array.isArray(value);
const invalid = (field: string) => json({ errorCode: "INVALID_ARGUMENT", errorName: "MapRenderingSymbolManagement:InvalidRequest", parameters: { field } }, { status: 400 });
const missing = (kind: string) => json({ errorCode: "NOT_FOUND", errorName: `MapRenderingSymbolManagement:${kind}NotFound` }, { status: 404 });
const mayEdit = (entry: ManagedType) => currentUser().isAdmin || entry.createdBy === currentUser().id;
const idOf = (input: unknown): string | undefined => typeof input === "string" ? input : isRecord(input) ? String(input.id ?? input.rid ?? "") || undefined : undefined;
const page = <T>(items: T[], input: Entry) => {
	const offset = Math.max(0, Number(input.pageToken) || 0);
	const size = Math.max(1, Math.min(500, Number(input.pageSize) || 100));
	return { values: items.slice(offset, offset + size), nextPageToken: offset + size < items.length ? String(offset + size) : null };
};
export const symbolType = (id: string) => types.get(id);
export const symbolFile = (id: string) => files.get(id);
export const managedSymbolTypes = () => [...types.values()];

const valueKey = (value: unknown): string | undefined => {
	if (typeof value === "string") return value;
	if (!isRecord(value)) return undefined;
	if (typeof value.string === "string") return value.string;
	const struct = isRecord(value.struct) ? value.struct : undefined;
	const fields = struct && isRecord(struct.fields) ? struct.fields : undefined;
	if (!fields) return undefined;
	for (const field of Object.values(fields)) {
		const key = valueKey(field);
		if (key) return key;
	}
};
const previewSymbol = (logic: Entry, symbol: unknown) => {
	const key = valueKey(symbol);
	if (logic.type !== "fileBacked") return { type: "failure", failure: { errorName: "Default:InvalidArgument" } };
	const fileBacked = isRecord(logic.fileBacked) ? logic.fileBacked : undefined;
	const symbols = fileBacked && isRecord(fileBacked.symbols) ? fileBacked.symbols : undefined;
	const entry = key && symbols && isRecord(symbols[key]) ? symbols[key] : undefined;
	const file = entry && typeof entry.file === "string" ? files.get(entry.file) : undefined;
	if (!entry || !file) return { type: "failure", failure: { errorName: "Default:NotFound", parameters: { key: key ?? null } } };
	const raster = decodeRaster(Buffer.from(file.content, "base64"));
	if (!raster) return { type: "failure", failure: { errorName: "Default:InvalidArgument" } };
	const png = Buffer.from(encodePng(raster.rgba, raster.width, raster.height)).toString("base64");
	return { type: "success", success: { type: "image", image: { fileId: file.id, key, metadata: entry.metadata ?? null, src: `data:image/png;base64,${png}`, width: raster.width, height: raster.height } } };
};

const prefix = "/ai-fde/api/symbols";
export default {
	name: "map-symbol-management",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (!path.startsWith("/types/manage/") && !path.startsWith("/examples/manage/") && path !== "/files/manage/upload/temporary") return;
		const input = await ctx.body();
		if (!isRecord(input)) return invalid("body");
		if (path === "/types/manage/create" && ctx.method === "POST") {
			if (!isRecord(input.metadata) || typeof input.metadata.displayName !== "string") return invalid("metadata");
			const id = `ri.map-rendering-service.main.symbol-type.${crypto.randomUUID()}`;
			types.set(id, { createdBy: currentUser().id, id, rid: id, metadata: { ...input.metadata, displayName: input.metadata.displayName }, parentRid: input.parentRid, versions: [] });
			await persist("types", types);
			return json({ id });
		}
		if (path === "/types/manage/update" && ctx.method === "PUT") {
			const id = idOf(input);
			const current = id ? types.get(id) : undefined;
			if (!current) return missing("SymbolType");
			if (!mayEdit(current)) return permissionDenied();
			if (!isRecord(input.metadata)) return invalid("metadata");
			current.metadata = { ...current.metadata, ...input.metadata, displayName: typeof input.metadata.displayName === "string" ? input.metadata.displayName : current.metadata.displayName };
			await persist("types", types);
			return json({ id, metadata: current.metadata });
		}
		if (path === "/types/manage/load" && ctx.method === "PUT") {
			const requested = Array.isArray(input.types) ? input.types : [];
			return json({ types: requested.map((ref) => {
				const entry = types.get(idOf(ref) ?? "");
				return entry ? { type: "success", success: { ...entry, createdBy: undefined, versionIds: entry.versions.map((v) => v.version).reverse() } } : { type: "notFound", notFound: {} };
			}) });
		}
		if (path === "/types/manage/versions/create" && ctx.method === "POST") {
			const id = idOf(input);
			const entry = id ? types.get(id) : undefined;
			if (!entry) return missing("SymbolType");
			if (!mayEdit(entry)) return permissionDenied();
			if (!isRecord(input.logic)) return invalid("logic");
			const version = `${entry.versions.length + 1}.0.0`;
			if (input.commitAsVersion !== version) return json({ type: "incorrectVersion", incorrectVersion: { expectedVersion: version } });
			if (input.priorVersion !== undefined && input.priorVersion !== null && input.priorVersion !== entry.versions.at(-1)?.version) return invalid("priorVersion");
			entry.versions.push({ version, logic: input.logic });
			await persist("types", types);
			return json({ type: "success", success: { version } });
		}
		if (path === "/types/manage/versions/preview" && ctx.method === "PUT") {
			const symbols = Array.isArray(input.symbols) ? input.symbols : [];
			if (!isRecord(input.logic)) return invalid("logic");
			const logic = input.logic;
			return json({ symbols: symbols.map((symbol) => previewSymbol(logic, symbol)) });
		}
		if (path === "/files/manage/upload/temporary" && ctx.method === "POST") {
			if (!Array.isArray(input.files)) return invalid("files");
			const uploaded = input.files.map((file) => {
				const content = isRecord(file) ? file.content : undefined;
				if (typeof content !== "string" || content.length > 5_000_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(content)) return { type: "validationFailed", validationFailed: { reason: "content" } };
				const id = crypto.randomUUID();
				files.set(id, { id, symbolType: input.symbolType, usage: input.usage, content });
				return { type: "success", success: { id } };
			});
			await persist("files", files);
			return json({ files: uploaded });
		}
		if (path === "/examples/manage/edit" && ctx.method === "POST") {
			if (typeof input.symbolType !== "string" || !types.has(input.symbolType)) return missing("SymbolType");
			if (!mayEdit(types.get(input.symbolType) as ManagedType)) return permissionDenied();
			const key = input.symbolType;
			const created = (Array.isArray(input.create) ? input.create : []).map((item) => {
				const id = crypto.randomUUID();
				const value = { id, revision: 1, definition: isRecord(item) ? item.definition : undefined, symbolType: key };
				examples.set(id, value);
				return { type: "success", success: value };
			});
			const updated = (Array.isArray(input.update) ? input.update : []).map((item) => {
				const id = isRecord(item) && typeof item.id === "string" ? item.id : "";
				const old = examples.get(id);
				if (!isRecord(item) || !old || old.symbolType !== key || old.revision !== item.ifRevision) return { type: "validationFailed", validationFailed: { id } };
				const value = { ...old, revision: old.revision + 1, definition: item.definition };
				examples.set(id, value);
				return { type: "updated", updated: value };
			});
			const deleted = (Array.isArray(input.delete) ? input.delete : []).map((item) => {
				const id = isRecord(item) && typeof item.id === "string" ? item.id : "";
				const old = examples.get(id);
				if (!isRecord(item) || !old || old.symbolType !== key || old.revision !== item.ifRevision) return { type: "validationFailed", validationFailed: { id } };
				examples.delete(id);
				return { type: "success", success: { id } };
			});
			await persist("examples", examples);
			return json({ create: created, update: updated, delete: deleted });
		}
		if (path === "/examples/manage/list" && ctx.method === "PUT") {
			const result = page([...examples.values()].filter((entry) => entry.symbolType === input.symbolType), input);
			return json({ examples: result.values, nextPageToken: result.nextPageToken });
		}
		if (path === "/examples/manage/load" && ctx.method === "PUT") {
			const ids = Array.isArray(input.examples) ? input.examples : [];
			return json({ examples: Object.fromEntries(ids.map((id) => [String(id), examples.get(String(id))?.symbolType === input.symbolType ? examples.get(String(id)) : null])) });
		}
	},
} satisfies Service;

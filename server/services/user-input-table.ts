import { kvGet, kvSet, pg, transaction } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { enforcementEnabled, MarkingAccessError, markingsHeldBy } from "../lib/markings-enforce";
import { conflict, invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { pipelineSandboxSnapshots } from "./eddie";

const prefix = "/eddie/api/user-input-table";
const namespace = "eddie-user-input-tables";
type PhysicalType = { type: string };
type Field = { name: string; type: string | PhysicalType | { types: { physicalType: PhysicalType; typeId?: string }[] } };
type Cell = { type: string; [key: string]: unknown };
type Rows = { schema: { fields: Field[] }; rows: Cell[][] };
type Version = Rows & { metadata: { displayName: string; createdAt: string; createdBy: string }; sandboxId: string };
type Table = { tableId: string; pipelineRid: string; markings: unknown[]; latestVersion: string; versions: Record<string, Version> };

const references = (node: unknown, id: string): boolean => {
	if (Array.isArray(node)) return node.some((child) => references(child, id));
	if (!node || typeof node !== "object") return false;
	const record = node as Record<string, unknown>;
	return record.tableId === id || (record.userInputTable as { id?: string } | undefined)?.id === id || Object.values(record).some((child) => references(child, id));
};

const fieldType = (field: Field | undefined) => {
	const type = field?.type;
	if (typeof type === "string") return type.toLowerCase();
	if (!type || typeof type !== "object") return undefined;
	if ("types" in type) {
		if (!Array.isArray(type.types)) return undefined;
		const physical = (type.types.find((entry) => entry && !entry.typeId) ?? type.types[0])?.physicalType?.type;
		return typeof physical === "string" ? physical.toLowerCase() : undefined;
	}
	return typeof type.type === "string" ? type.type.toLowerCase() : undefined;
};
const literalValue = (cell: Cell) => {
	const payload = cell[cell.type];
	return payload && typeof payload === "object" && "value" in payload ? payload.value : payload;
};
const numericTypes = ["byte", "short", "integer", "long", "biglong", "double", "float", "decimal", "decimalstronglytyped"];
const integerTypes = ["byte", "short", "integer", "long", "biglong"];
const matchesType = (cell: Cell, expected: string) => {
	if (!cell || typeof cell.type !== "string") return false;
	if (cell.type === "null") return true;
	const value = literalValue(cell);
	if (expected === "string" || expected === "boolean") return cell.type === expected && typeof value === expected;
	if (numericTypes.includes(expected)) {
		if (!numericTypes.includes(cell.type.toLowerCase()) || (typeof value !== "number" && typeof value !== "string") || !String(value).trim()) return false;
		return Number.isFinite(Number(value)) && (!integerTypes.includes(expected) || Number.isInteger(Number(value)));
	}
	if (expected === "any") return value !== undefined;
	return cell.type === (expected === "timestamp" ? "datetime" : expected.replace(/v2$/, "")) && value !== undefined;
};
const validationError = (type: string, detail: Record<string, unknown>) => ({ type, [type]: detail });
const validate = (raw: Partial<Rows> | null | undefined) => {
	raw ??= {};
	const errors = [];
	if (!Array.isArray(raw.schema?.fields)) return [validationError("wrongType", { expectedType: "schema.fields list", actualType: typeof raw.schema?.fields })];
	if (!Array.isArray(raw.rows)) return [validationError("wrongType", { expectedType: "rows list", actualType: typeof raw.rows })];
	const names = new Set<string>();
	for (const field of raw.schema.fields) {
		if (typeof field?.name !== "string" || !field.name.trim()) errors.push(validationError("invalidColumnName", { invalidName: field?.name ?? "" }));
		else if (names.has(field.name)) errors.push(validationError("duplicateColumn", { name: field.name }));
		else names.add(field.name);
		if (!fieldType(field)) errors.push(validationError("wrongType", { expectedType: "physical type", actualType: "unknown" }));
	}
	for (const [index, row] of raw.rows.entries()) {
		if (!Array.isArray(row) || row.length !== raw.schema.fields.length) {
			errors.push(validationError("invalidManuallyEnteredRowSize", { rowIndex: index }));
			continue;
		}
		for (const [column, cell] of row.entries()) {
			const field = raw.schema.fields[column];
			const expected = fieldType(field) ?? "unknown";
			if (!matchesType(cell, expected)) errors.push(validationError("wrongType", { expectedType: expected, actualType: cell?.type ?? "unknown", rowIndex: index, columnIndex: column }));
		}
	}
	return errors;
};

const checkMarkings = async (markings: unknown[]) => {
	if (!markings.length || !enforcementEnabled()) return;
	const held = new Set((await markingsHeldBy(currentUser().id)).map(({ id }) => id));
	const missing = markings.flatMap((marking) => {
		const id = typeof marking === "string" ? marking : (marking as { id?: string } | null)?.id;
		return id && !held.has(id) ? [id] : [];
	});
	if (missing.length) throw new MarkingAccessError(missing);
};

const missing = () => resourceNotFound("Default:NotFound");
const findVersion = (table: Table, id: unknown) => typeof id === "string" && Object.hasOwn(table.versions, id) ? table.versions[id] : undefined;
const versionOf = (raw: Rows & { displayName?: string; sandboxId?: string }, previous?: Version): Version => ({
	schema: raw.schema,
	rows: raw.rows,
	metadata: { displayName: raw.displayName ?? previous?.metadata.displayName ?? "", createdAt: new Date().toISOString(), createdBy: currentUser().id },
	sandboxId: raw.sandboxId ?? previous?.sandboxId ?? "master",
});

const svc: Service = {
	name: "user-input-table",
	prefix,
	handle: async ({ path, method, body }) => {
		const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (method === "POST" && parts.length === 1 && ["validate", "create"].includes(parts[0])) {
			const raw = await body();
			const errors = validate(raw);
			if (parts[0] === "validate") return json({ errors });
			if (errors.length) return invalidArgument("Default:InvalidArgument", { errors });
			if (typeof raw.pipelineRid !== "string" || !pipelineSandboxSnapshots(raw.pipelineRid).some((s) => s.sandboxId === (raw.sandboxId ?? "master"))) return missing();
			await assertAccess(raw.pipelineRid, WRITE);
			await checkMarkings(Array.isArray(raw.markings) ? raw.markings : []);
			const tableId = crypto.randomUUID();
			const versionId = crypto.randomUUID();
			const table: Table = { tableId, pipelineRid: raw.pipelineRid, markings: Array.isArray(raw.markings) ? raw.markings : [], latestVersion: versionId, versions: { [versionId]: versionOf(raw) } };
			await kvSet(namespace, tableId, table);
			return json({ tableId, versionId });
		}
		if (method === "POST" && parts.length === 2 && parts[1] === "snapshot") {
			const raw = await body();
			const errors = validate(raw);
			if (errors.length) return invalidArgument("Default:InvalidArgument", { errors });
			return transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${parts[0]}))`;
				const table = await kvGet<Table>(namespace, parts[0]);
				if (!table || table.pipelineRid !== raw.pipelineRid) return missing();
				await assertAccess(table.pipelineRid, WRITE);
				await checkMarkings(table.markings);
				if (raw.fromVersion !== table.latestVersion) return conflict("Default:Conflict", { latestVersion: table.latestVersion });
				const newVersion = crypto.randomUUID();
				table.versions[newVersion] = versionOf(raw, table.versions[table.latestVersion]);
				table.latestVersion = newVersion;
				await kvSet(namespace, table.tableId, table);
				return json({ newVersion });
			});
		}
		if (method === "PUT" && parts.length === 2 && parts[1] === "tables") {
			const raw = await body();
			const rows = await pg`select value from kv where namespace = ${namespace} and value->>'pipelineRid' = ${parts[0]} order by key`;
			const tables = rows.map((r) => r.value as Table).filter((t) => !raw?.sandboxId || Object.values(t.versions).some((v) => v.sandboxId === raw.sandboxId)).map((t) => ({ tableId: t.tableId, versionId: t.latestVersion, metadata: t.versions[t.latestVersion].metadata }));
			return json({ tables });
		}
		const tableRoute = (method === "DELETE" && parts.length === 2)
			|| (method === "GET" && ((parts.length === 3 && parts[2] === "markings") || (parts.length === 4 && parts[2] === "version")))
			|| (method === "PUT" && parts.length === 3 && ["version-metadata", "sandbox-usages"].includes(parts[2]));
		if (!tableRoute) return undefined;
		const table = await kvGet<Table>(namespace, parts[1]);
		if (!table || table.pipelineRid !== parts[0]) return missing();
		if (method === "DELETE" && parts.length === 2) {
			await assertAccess(table.pipelineRid, WRITE);
			await checkMarkings(table.markings);
			await transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${table.tableId}))`;
				await pg`delete from kv where namespace = ${namespace} and key = ${table.tableId}`;
			});
			return new Response(null, { status: 204 });
		}
		if (method === "GET" && parts.length === 3 && parts[2] === "markings") return json({ cbacMarkings: table.markings });
		if (method === "GET" && parts.length === 4 && parts[2] === "version") {
			await checkMarkings(table.markings);
			const version = findVersion(table, parts[3]);
			return version ? json({ rows: version.rows, schema: version.schema }) : missing();
		}
		if (method === "PUT" && parts.length === 3 && parts[2] === "version-metadata") {
			const raw = await body();
			const version = findVersion(table, raw?.version ?? table.latestVersion);
			return version ? json({ metadata: version.metadata }) : missing();
		}
		if (method === "PUT" && parts.length === 3 && parts[2] === "sandbox-usages") {
			const raw = await body();
			const usages = pipelineSandboxSnapshots(table.pipelineRid).filter((s) => (!raw?.sandboxIds || raw.sandboxIds.includes(s.sandboxId)) && references(s.snapshot, table.tableId)).map(({ sandboxId }) => ({ sandboxId }));
			return json({ usages });
		}
		return undefined;
	},
};
export default svc;

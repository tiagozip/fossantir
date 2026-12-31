import { authorize, WRITE } from "./access";
import {
	branches,
	byRid,
	files,
	me,
	notifyTransactionCommit,
	now,
	resources,
	schemas,
	transactions,
	type Field,
} from "./store";

export const foundryTypeOfDuck = (type: string) => {
	const name = type.toUpperCase();
	if (name === "TINYINT" || name === "UTINYINT") return "BYTE";
	if (name === "SMALLINT" || name === "USMALLINT") return "SHORT";
	if (name === "INTEGER" || name === "UINTEGER") return "INTEGER";
	if (/^(BIGINT|HUGEINT|UBIGINT)$/.test(name)) return "LONG";
	if (name === "FLOAT" || name === "REAL") return "FLOAT";
	if (name === "DOUBLE") return "DOUBLE";
	if (name.startsWith("DECIMAL") || name.startsWith("NUMERIC")) return "DECIMAL";
	if (name === "BOOLEAN") return "BOOLEAN";
	if (name === "DATE") return "DATE";
	if (name.startsWith("TIMESTAMP")) return "TIMESTAMP";
	return "STRING";
};

const cell = (value: unknown) => {
	if (value === null || value === undefined) return "";
	if (value instanceof Date) return value.toISOString();
	const text = typeof value === "object" ? JSON.stringify(value) : String(value);
	return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const toCsv = (names: string[], rows: unknown[][]) =>
	`${[names, ...rows].map((row) => row.map(cell).join(",")).join("\n")}\n`;

export const commitCsv = (
	datasetRid: string,
	branch: string,
	type: "SNAPSHOT" | "APPEND",
	csv: string | string[],
	fields: Field[],
) => {
	const rid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	const ts = now();
	transactions.push({
		rid,
		datasetRid,
		branchId: branch,
		status: "COMMITTED",
		type,
		startedAt: ts,
		closedAt: ts,
	});
	const parts = Array.isArray(csv) ? csv : [csv];
	for (const [index, content] of parts.entries()) {
		const id = rid.split(".").at(-1);
		const path = parts.length === 1
			? type === "SNAPSHOT" ? "data.csv" : `part-${id}.csv`
			: `part-${id}-${index}.csv`;
		files.push({ path, datasetRid, transactionRid: rid, sizeBytes: Buffer.byteLength(content), content });
	}
	const schema = schemas.find((s) => s.datasetRid === datasetRid && s.branchId === branch);
	if (schema) schema.fields = fields;
	else schemas.push({ datasetRid, branchId: branch, fields });
	notifyTransactionCommit(datasetRid);
	return rid;
};

const parentsFor = (path: string) => {
	const names = path.replace(/^\/+|\/+$/g, "").split("/");
	const name = names.pop() ?? path;
	const containers = resources.filter(
		(r) => r.type === "compass-folder" || r.type === "compass-project",
	);
	const pathOf = (rid: string | null): string[] => {
		const at = rid ? byRid(rid) : undefined;
		return at ? [...pathOf(at.parent), at.name] : [];
	};
	const wanted = names.join("/");
	const candidates = names.length
		? containers.filter((r) => {
				const full = pathOf(r.rid);
				return full.join("/") === wanted || full.slice(1).join("/") === wanted;
			})
		: containers.slice(0, 1);
	return { name, wanted, candidates };
};

export const createDatasetIn = (parentRid: string, name: string, branchId = "master") => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const ts = now();
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: parentRid,
		createdBy: me.id,
		createdAt: ts,
		updatedAt: ts,
	});
	branches.push({
		id: branchId,
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: ts,
	});
	return rid;
};

export const createDatasetAt = (path: string) => {
	const { name, wanted, candidates } = parentsFor(path);
	const parent = candidates[0];
	if (!parent) throw new Error(`no folder at /${wanted} to create ${name} in`);
	return createDatasetIn(parent.rid, name);
};

export const createWritableDatasetAt = async (path: string) => {
	const { name, wanted, candidates } = parentsFor(path);
	for (const candidate of candidates)
		if ((await authorize(candidate.rid, WRITE)).allowed)
			return createDatasetIn(candidate.rid, name);
	throw new Error(`no folder at /${wanted} to create ${name} in`);
};

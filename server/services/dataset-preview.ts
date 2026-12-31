import {
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, extname, join } from "node:path";
import { rawReadAllowed } from "../lib/access";
import { isVirtual } from "../lib/dataset-rows";
import { unionInputsOf } from "../lib/dataset-view-store";
import {
	branchesOf,
	type DataFile,
	dataDir,
	type Field,
	fileLocation,
	filesOf,
	schemaOf,
	txnsOf,
} from "../lib/store";
import { duckdb } from "../query/connections";
import { hasStream } from "../lib/streams";
import { execute } from "../query/executor";
import { quoteString } from "../query/sql";
import { json, type Service } from "../router";

const numericTypes = new Set([
	"INTEGER",
	"LONG",
	"SHORT",
	"BYTE",
	"FLOAT",
	"DOUBLE",
	"DECIMAL",
]);

const parseDelimited = (text: string, delimiter = ",") => {
	const rows: string[][] = [];
	let field = "";
	let row: string[] = [];
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i++;
					continue;
				}
				quoted = false;
				continue;
			}
			field += c;
			continue;
		}
		if (c === '"') {
			quoted = true;
			continue;
		}
		if (c === delimiter) {
			row.push(field);
			field = "";
			continue;
		}
		if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			row.push(field);
			field = "";
			if (row.length > 1 || row[0] !== "") rows.push(row);
			row = [];
			continue;
		}
		field += c;
	}
	if (field !== "" || row.length) {
		row.push(field);
		if (row.length > 1 || row[0] !== "") rows.push(row);
	}
	return rows;
};

const coerceValue = (fieldType: string, value: unknown): unknown => {
	if (value === null || value === undefined || value === "") return null;
	const upper = fieldType.toUpperCase();
	if (upper === "BOOLEAN") {
		if (typeof value === "boolean") return value;
		return String(value).toLowerCase() === "true";
	}
	if (numericTypes.has(upper)) {
		if (typeof value === "number") return Number.isFinite(value) ? value : null;
		const number = Number(value);
		return Number.isFinite(number) ? number : null;
	}
	if (
		upper === "TIMESTAMP" &&
		typeof value === "string" &&
		/^\d{4}-\d\d-\d\d \d\d:\d\d/.test(value)
	)
		return `${value.replace(" ", "T")}Z`;
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
};

const parseByteLimit = (url: URL) => {
	const requested = Number(url.searchParams.get("bytesSizeLimit") ?? 1048576);
	return Number.isFinite(requested) && requested > 0
		? Math.min(requested, 10485760)
		: 1048576;
};

const readTextContent = (file: DataFile) => {
	if (typeof file.content === "string" && file.content.length > 0)
		return file.content;
	const target = join(dataDir, file.location || fileLocation(file));
	if (existsSync(target)) return readFileSync(target, "utf8");
	return "";
};

const hasBytes = (path: string) => existsSync(path) && statSync(path).size > 0;

const resolveParquetPath = (file: DataFile) => {
	const target = join(dataDir, file.location || fileLocation(file));
	if (hasBytes(target)) return target;
	if (typeof file.content === "string" && file.content.length > 0) {
		const tempTarget = join(
			dataDir,
			"tmp-preview",
			`${file.transactionRid}-${file.path.replace(/[^a-zA-Z0-9._-]/g, "_")}`,
		);
		if (!existsSync(tempTarget)) {
			mkdirSync(dirname(tempTarget), { recursive: true });
			const buf = file.content.startsWith("PAR1")
				? Buffer.from(file.content, "latin1")
				: Buffer.from(file.content, "base64");
			writeFileSync(tempTarget, buf);
		}
		return tempTarget;
	}
	return undefined;
};

const extractSyncFileRows = (file: DataFile, fields: Field[]): unknown[][] => {
	const ext = extname(file.path).toLowerCase();
	if (ext === ".csv" || ext === ".tsv") {
		const content = readTextContent(file).replace(/^\uFEFF/, "");
		const records = parseDelimited(content, ext === ".tsv" ? "\t" : ",");
		const header = records.shift() ?? [];
		const indices = fields.map((field) => header.indexOf(field.name));
		return records.map((record) =>
			fields.map((field, index) =>
				coerceValue(field.type, record[indices[index]] ?? ""),
			),
		);
	}
	if (ext === ".json" || ext === ".jsonl" || ext === ".ndjson") {
		const content = readTextContent(file).replace(/^\uFEFF/, "").trim();
		if (!content) return [];
		const parsed: unknown[] = content.startsWith("[")
			? JSON.parse(content)
			: content
					.split(/\r?\n/)
					.filter((line) => line.trim().length > 0)
					.map((line) => JSON.parse(line));
		return parsed.map((item) =>
			fields.map((field, index) => {
				const raw = Array.isArray(item)
					? item[index]
					: (item as Record<string, unknown>)?.[field.name];
				return coerceValue(field.type, raw);
			}),
		);
	}
	return [];
};

const extractParquetRows = async (
	file: DataFile,
	fields: Field[],
): Promise<unknown[][]> => {
	const target = resolveParquetPath(file);
	if (!target) return [];
	const result = await duckdb(
		`SELECT * FROM read_parquet(${quoteString("duckdb", target)}, union_by_name = true) LIMIT 10000`,
		[],
		[],
		undefined,
		dirname(target),
	);
	const indices = fields.map((field) =>
		result.columns.findIndex((column) => column.name === field.name),
	);
	return result.rows.map((row) =>
		fields.map((field, index) =>
			coerceValue(field.type, row[indices[index]] ?? null),
		),
	);
};

const capRowsByBytes = (
	candidateRows: unknown[][],
	byteLimit: number,
	maxRows = 1000,
) => {
	const rows: unknown[][] = [];
	let bytes = 0;
	let isTruncated = false;
	for (const row of candidateRows) {
		bytes += Buffer.byteLength(JSON.stringify(row));
		if (bytes > byteLimit || rows.length >= maxRows) {
			isTruncated = true;
			break;
		}
		rows.push(row);
	}
	return { rows, isTruncated };
};

export const handleDatasetPreviewSyncOrAsync = (
	datasetRid: string,
	branchId: string,
	url: URL,
): Promise<Response> | Response => {
	const schema = schemaOf(datasetRid, branchId);
	if (
		!schema ||
		(!branchesOf(datasetRid).some((branch) => branch.id === branchId) && !unionInputsOf(datasetRid, branchId))
	)
		return json(
			{
				errorCode: "NOT_FOUND",
				errorName: "DatasetPreview:DatasetNotFound",
				parameters: { datasetRid, branchId },
			},
			{ status: 404 },
		);
	const byteLimit = parseByteLimit(url);
	if (isVirtual(datasetRid, branchId) || hasStream(datasetRid, branchId) || !rawReadAllowed(datasetRid, branchId)) {
		return execute(
			{
				kind: "limit",
				limit: 1000,
				input: { kind: "scan", dataset: datasetRid },
			},
			{ branchId },
		).then((result) => {
			const indices = schema.fields.map((field) =>
				result.columns.findIndex((column) => column.name === field.name),
			);
			const candidateRows = result.rows.map((row) =>
				schema.fields.map((field, index) =>
					coerceValue(field.type, row[indices[index]] ?? null),
				),
			);
			const { rows, isTruncated } = capRowsByBytes(candidateRows, byteLimit);
			return json({
				type: "success",
				success: {
					rows,
					foundryFields: schema.fields.map((field) => ({
						...field,
						type: field.type.toUpperCase(),
						customMetadata: {},
					})),
					isTruncated: isTruncated || result.rows.length >= 1000,
				},
			});
		});
	}
	const committed = txnsOf(datasetRid).filter(
		(transaction) =>
			transaction.branchId === branchId && transaction.status === "COMMITTED",
	);
	const end = url.searchParams.get("endTransactionRid");
	const endIndex = end
		? committed.findIndex((transaction) => transaction.rid === end)
		: committed.length - 1;
	if (endIndex < 0)
		return json(
			{
				errorCode: "NOT_FOUND",
				errorName: "DatasetPreview:TransactionNotFound",
				parameters: { end },
			},
			{ status: 404 },
		);
	const selected = committed.slice(0, endIndex + 1);
	const snapshot = selected.findLastIndex(
		(transaction) => transaction.type === "SNAPSHOT",
	);
	const visible = new Set(
		selected
			.slice(Math.max(0, snapshot))
			.map((transaction) => transaction.rid),
	);
	const active = [
		...new Map(
			filesOf(datasetRid)
				.filter((file) => visible.has(file.transactionRid))
				.map((file) => [file.path, file]),
		).values(),
	];
	const hasParquet = active.some(
		(file) => extname(file.path).toLowerCase() === ".parquet",
	);
	if (!hasParquet) {
		const candidateRows = active.flatMap((file) =>
			extractSyncFileRows(file, schema.fields),
		);
		const { rows, isTruncated } = capRowsByBytes(candidateRows, byteLimit);
		return json({
			type: "success",
			success: {
				rows,
				foundryFields: schema.fields.map((field) => ({
					...field,
					type: field.type.toUpperCase(),
					customMetadata: {},
				})),
				isTruncated,
			},
		});
	}
	return (async () => {
		const candidateRows: unknown[][] = [];
		for (const file of active) {
			const ext = extname(file.path).toLowerCase();
			if (ext === ".parquet")
				candidateRows.push(...(await extractParquetRows(file, schema.fields)));
			else candidateRows.push(...extractSyncFileRows(file, schema.fields));
		}
		const { rows, isTruncated } = capRowsByBytes(candidateRows, byteLimit);
		return json({
			type: "success",
			success: {
				rows,
				foundryFields: schema.fields.map((field) => ({
					...field,
					type: field.type.toUpperCase(),
					customMetadata: {},
				})),
				isTruncated,
			},
		});
	})();
};

const svc: Service = {
	name: "dataset-preview",
	prefix: "/contour/api/dataset-preview",
	handle: ({ path, method, url }) => {
		if (method !== "GET") return undefined;
		const match = path.match(
			/^\/contour\/api\/dataset-preview\/v2\/([^/]+)\/branches\/([^/]+)\/async$/,
		);
		if (!match) return undefined;
		const datasetRid = decodeURIComponent(match[1]);
		const branchId = decodeURIComponent(match[2]);
		return handleDatasetPreviewSyncOrAsync(datasetRid, branchId, url);
	},
};

export default svc;

import { createHmac } from "node:crypto";
import { SQL } from "bun";
import { isSecretRef, resolveSecret } from "../query/connections";
import { assertPublicTarget } from "./connector-rest";
import { assertPublicUrl } from "./egress";
import { safeRegex } from "./safe-regex";
import type { Field, Rid } from "./store";
import {
	branches,
	files,
	me,
	notifyTransactionCommit,
	now,
	resources,
	schemas,
	transactions,
	scheduleFlush,
} from "./store";

export type ConnectorKindId = "inline-rows" | "csv-url" | "postgres" | "s3" | "s3-prefix";

export type Row = Record<string, string | number | boolean | null>;

export type SyncResult = {
	datasetRid: Rid;
	transactionRid: Rid;
	rowCount: number;
	fields: Field[];
	appended?: boolean;
};

export type ConnectorKind = {
	id: ConnectorKindId;
	name: string;
	description: string;
	category?: string;
	capabilities?: string[];
	configFields: Array<{
		key: string;
		label: string;
		required: boolean;
		secret?: boolean;
		type?: "string" | "number" | "boolean" | "select" | "json" | "text";
		options?: string[];
		default?: string | number | boolean;
		help?: string;
	}>;
	pull: (config: Record<string, unknown>) => Promise<Row[]>;
	pullIncremental?: (
		config: Record<string, unknown>,
		state: Record<string, unknown>,
	) => Promise<{
		rows: Row[];
		state: Record<string, unknown>;
		append: boolean;
	}>;
	fieldsOf?: (config: Record<string, unknown>, rows: Row[]) => Promise<Field[]>;
};

export type Connector = {
	id: string;
	name: string;
	kind: ConnectorKindId;
	config: Record<string, unknown>;
	datasetRid: Rid | null;
	status: "created" | "syncing" | "synced" | "error";
	lastSync: string | null;
	lastError: string | null;
	rowCount: number;
	createdAt: string;
	state: Record<string, unknown>;
};

const kinds = new Map<ConnectorKindId, ConnectorKind>();
const connectors = new Map<string, Connector>();

export const registerKind = (kind: ConnectorKind) => {
	kinds.set(kind.id, kind);
	return kind;
};

export const listKinds = () => [...kinds.values()];
export const getKind = (id: string) => kinds.get(id as ConnectorKindId);

export const listConnectors = () => [...connectors.values()];
export const getConnector = (id: string) => connectors.get(id);
export const deleteConnector = (id: string) => {
	const connector = connectors.get(id);
	if (!connector) return false;
	const rid = connector.datasetRid;
	if (rid) {
		const remove = <T>(arr: T[], pred: (x: T) => boolean) => {
			for (let i = arr.length - 1; i >= 0; i--)
				if (pred(arr[i])) arr.splice(i, 1);
		};
		remove(resources, (x) => x.rid === rid);
		remove(branches, (x) => x.datasetRid === rid);
		remove(transactions, (x) => x.datasetRid === rid);
		remove(files, (x) => x.datasetRid === rid);
		remove(schemas, (x) => x.datasetRid === rid);
		scheduleFlush();
	}
	return connectors.delete(id);
};

const rid = (prefix: string) =>
	`${prefix}.${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

export class InvalidConnectorConfig extends Error {}

const secretKeys = (kind: ConnectorKind) =>
	kind.configFields.filter((f) => f.secret).map((f) => f.key);

const checkSecrets = (kind: ConnectorKind, config: Record<string, unknown>) => {
	for (const key of secretKeys(kind)) {
		const value = config[key];
		if (value === undefined || value === null || value === "") continue;
		if (!isSecretRef(value))
			throw new InvalidConnectorConfig(
				`${key} is a credential, so it must be a secret reference: env:NAME, file:name, pass://vault/item/field or cred:scope/id`,
			);
	}
};

const withSecrets = (kind: ConnectorKind, config: Record<string, unknown>) => {
	const resolved = { ...config };
	for (const key of secretKeys(kind)) {
		const value = config[key];
		if (typeof value === "string" && value) resolved[key] = resolveSecret(value);
	}
	return resolved;
};

export const createConnector = (input: {
	name: string;
	kind: ConnectorKindId;
	config?: Record<string, unknown>;
}) => {
	const kind = kinds.get(input.kind);
	if (!kind) return undefined;
	checkSecrets(kind, input.config ?? {});
	const id = rid("conn");
	const connector: Connector = {
		id,
		name: input.name,
		kind: input.kind,
		config: input.config ?? {},
		datasetRid: null,
		status: "created",
		lastSync: null,
		lastError: null,
		rowCount: 0,
		createdAt: now(),
		state: {},
	};
	connectors.set(id, connector);
	return connector;
};

const parseCsv = (text: string): Row[] => {
	const lines = text
		.replace(/\r\n/g, "\n")
		.split("\n")
		.filter((l) => l.length > 0);
	if (lines.length === 0) return [];
	const header = splitCsvLine(lines[0]);
	return lines.slice(1).map((line) => {
		const cells = splitCsvLine(line);
		const row: Row = {};
		header.forEach((key, i) => {
			row[key] = cells[i] ?? null;
		});
		return row;
	});
};

const splitCsvLine = (line: string): string[] => {
	const out: string[] = [];
	let cur = "";
	let quoted = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		if (quoted) {
			if (ch === '"' && line[i + 1] === '"') {
				cur += '"';
				i++;
				continue;
			}
			if (ch === '"') {
				quoted = false;
				continue;
			}
			cur += ch;
			continue;
		}
		if (ch === '"') {
			quoted = true;
			continue;
		}
		if (ch === ",") {
			out.push(cur);
			cur = "";
			continue;
		}
		cur += ch;
	}
	out.push(cur);
	return out;
};

const inferType = (values: Array<string | number | boolean | null>): string => {
	let seen = false;
	let allInt = true;
	let allNum = true;
	let allBool = true;
	for (const v of values) {
		if (v === null || v === "") continue;
		seen = true;
		const s = String(v).trim();
		if (!/^-?\d+$/.test(s)) allInt = false;
		if (Number.isNaN(Number(s))) allNum = false;
		if (s !== "true" && s !== "false") allBool = false;
	}
	if (!seen) return "STRING";
	if (allInt) return "INTEGER";
	if (allBool) return "BOOLEAN";
	if (allNum) return "DOUBLE";
	return "STRING";
};

const rowsToFields = (rows: Row[]): Field[] => {
	const keys: string[] = [];
	for (const row of rows)
		for (const k of Object.keys(row)) if (!keys.includes(k)) keys.push(k);
	return keys.map((name) => {
		const col = rows.map((r) => r[name] ?? null);
		const nullable = col.some((v) => v === null || v === "");
		return { name, type: inferType(col), nullable };
	});
};

const rowsToCsv = (rows: Row[], fields: Field[]): string => {
	const esc = (v: string | number | boolean | null) => {
		const s = v === null ? "" : String(v);
		return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
	};
	const header = fields.map((f) => esc(f.name)).join(",");
	const body = rows
		.map((r) => fields.map((f) => esc(r[f.name] ?? null)).join(","))
		.join("\n");
	return `${header}\n${body}\n`;
};

const datasetsFolder = "ri.compass.main.folder.datasets";

export const sync = async (connector: Connector): Promise<SyncResult> => {
	const kind = kinds.get(connector.kind);
	if (!kind) throw new Error(`unknown connector kind: ${connector.kind}`);
	connector.status = "syncing";
	connector.lastError = null;
	try {
		const resolved = withSecrets(kind, connector.config);
		const pulled = kind.pullIncremental
			? await kind.pullIncremental(resolved, connector.state ?? {})
			: { rows: await kind.pull(resolved), state: connector.state, append: false };
		const { rows } = pulled;
		const append = pulled.append && connector.datasetRid !== null;
		const previousFields = connector.datasetRid
			? schemas.find((x) => x.datasetRid === connector.datasetRid)?.fields
			: undefined;
		const fields =
			append && previousFields
				? previousFields
				: kind.fieldsOf
					? await kind.fieldsOf(resolved, rows)
					: rowsToFields(rows);
		const datasetRid =
			connector.datasetRid ?? `ri.foundry.main.dataset.${connector.id}`;
		const stamp = now();
		if (append && rows.length === 0) {
			connector.state = pulled.state;
			connector.status = "synced";
			connector.lastSync = stamp;
			const last = transactions.findLast((x) => x.datasetRid === datasetRid);
			return {
				datasetRid,
				transactionRid: last?.rid ?? "",
				rowCount: 0,
				fields,
				appended: true,
			};
		}
		const csv = rowsToCsv(rows, fields);
		const txnRid = rid("ri.foundry-catalog.main.transaction");

		if (!connector.datasetRid) {
			resources.push({
				rid: datasetRid,
				name: connector.name,
				type: "dataset",
				parent: datasetsFolder,
				createdBy: me.id,
				createdAt: stamp,
				updatedAt: stamp,
				description: `synced from ${kind.name} connector`,
			});
			branches.push({
				id: "master",
				rid: rid("ri.foundry-catalog.main.branch"),
				datasetRid,
				parentBranchId: null,
				createdAt: stamp,
			});
		} else {
			const resource = resources.find((x) => x.rid === datasetRid);
			if (resource) resource.updatedAt = stamp;
			if (!append)
				for (let i = files.length - 1; i >= 0; i--)
					if (files[i].datasetRid === datasetRid) files.splice(i, 1);
			for (let i = schemas.length - 1; i >= 0; i--)
				if (schemas[i].datasetRid === datasetRid) schemas.splice(i, 1);
		}

		transactions.push({
			rid: txnRid,
			datasetRid,
			branchId: "master",
			status: "COMMITTED",
			type: append ? "APPEND" : "SNAPSHOT",
			startedAt: stamp,
			closedAt: stamp,
		});
		notifyTransactionCommit(datasetRid);
		files.push({
			path: append ? `part-${txnRid.split(".").pop()}.csv` : "data.csv",
			datasetRid,
			transactionRid: txnRid,
			sizeBytes: Buffer.byteLength(csv),
			content: csv,
		});
		schemas.push({ datasetRid, branchId: "master", fields });

		connector.state = pulled.state;
		connector.datasetRid = datasetRid;
		connector.status = "synced";
		connector.lastSync = stamp;
		connector.rowCount = append ? connector.rowCount + rows.length : rows.length;
		return {
			datasetRid,
			transactionRid: txnRid,
			rowCount: rows.length,
			fields,
			appended: append,
		};
	} catch (e) {
		connector.status = "error";
		connector.lastError = (e as Error).message;
		throw e;
	}
};

registerKind({
	id: "inline-rows",
	name: "Inline rows",
	description:
		"materialize rows supplied directly in the connector config into a dataset",
	configFields: [
		{ key: "rows", label: "Rows (array of objects)", required: true },
	],
	pull: async (config) => {
		const rows = config.rows;
		if (!Array.isArray(rows))
			throw new Error("config.rows must be an array of objects");
		return rows as Row[];
	},
});

registerKind({
	id: "csv-url",
	name: "CSV over HTTP",
	description: "fetch a csv file from a url and materialize it into a dataset",
	configFields: [
		{ key: "url", label: "CSV url", required: true },
		{ key: "inlineCsv", label: "Inline csv fallback", required: false },
	],
	pull: async (config) => {
		const inlineCsv =
			typeof config.inlineCsv === "string" ? config.inlineCsv : null;
		const url = typeof config.url === "string" ? config.url : null;
		if (!url) {
			if (inlineCsv) return parseCsv(inlineCsv);
			throw new Error("config.url is required");
		}
		try {
			await assertPublicTarget(url);
			const res = await fetch(url, {
				redirect: "manual",
				signal: AbortSignal.timeout(10000),
			});
			if (res.status >= 300 && res.status < 400)
				throw new Error(`redirect (${res.status}) not followed`);
			if (!res.ok) throw new Error(`fetch failed: ${res.status}`);
			return parseCsv(await res.text());
		} catch (e) {
			if (inlineCsv) return parseCsv(inlineCsv);
			throw new Error(
				`csv fetch blocked or failed (${(e as Error).message}); provide config.inlineCsv to seed without network`,
			);
		}
	},
});

const plain = (value: unknown): string | number | boolean | null => {
	if (value === null || value === undefined) return null;
	if (value instanceof Date)
		return value
			.toISOString()
			.replace("T", " ")
			.replace(/\.000Z$|Z$/, "");
	if (typeof value === "bigint")
		return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
	if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
	if (Array.isArray(value) || typeof value === "object")
		return JSON.stringify(value);
	if (
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	)
		return value;
	return String(value);
};

registerKind({
	id: "postgres",
	name: "PostgreSQL query",
	description:
		"run a query against a postgres database and materialize the result set",
	configFields: [
		{
			key: "connectionString",
			label: "Connection string",
			required: true,
			secret: true,
		},
		{ key: "query", label: "SQL query", required: true },
		{ key: "inlineRows", label: "Inline rows fallback", required: false },
	],
	pull: async (config) => {
		const inlineRows = config.inlineRows;
		if (Array.isArray(inlineRows)) return inlineRows as Row[];
		const connectionString =
			typeof config.connectionString === "string"
				? config.connectionString
				: "";
		const query = typeof config.query === "string" ? config.query.trim() : "";
		if (!connectionString)
			throw new Error("config.connectionString is required");
		if (!/^\s*(select|with)\b/i.test(query))
			throw new Error("config.query must be a select statement");
		await assertPublicUrl(connectionString, ["postgres:", "postgresql:"]);
		const sql = new SQL(connectionString, { max: 1, connectionTimeout: 10 });
		try {
			const records = (await sql.unsafe(query, [])) as Record<
				string,
				unknown
			>[];
			return records.map((record) =>
				Object.fromEntries(
					Object.entries(record).map(([key, value]) => [key, plain(value)]),
				),
			) as Row[];
		} finally {
			await sql.close();
		}
	},
});

const encodeS3Path = (key: string) =>
	key
		.split("/")
		.map((part) => encodeURIComponent(part))
		.join("/");

const sha256 = async (value: string | Uint8Array) => {
	const bytes =
		typeof value === "string" ? new TextEncoder().encode(value) : value;
	return Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString(
		"hex",
	);
};

const emptyHash =
	"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const s3Fetch = async (
	config: Record<string, unknown>,
	key: string,
	query: Record<string, string> = {},
) => {
	const bucket = String(config.bucket ?? "");
	const endpoint =
		typeof config.endpoint === "string" && config.endpoint
			? config.endpoint.replace(/\/$/, "")
			: `https://${bucket}.s3.amazonaws.com`;
	const path = encodeS3Path(key);
	const base = endpoint.includes(`://${bucket}.`)
		? `${endpoint}/${path}`
		: `${endpoint}/${bucket}/${path}`;
	const url = new URL(base);
	const canonicalQuery = Object.keys(query)
		.sort()
		.map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`)
		.join("&");
	url.search = canonicalQuery;
	const headers: Record<string, string> = {};
	const accessKeyId =
		typeof config.accessKeyId === "string" ? config.accessKeyId : "";
	const secretAccessKey =
		typeof config.secretAccessKey === "string" ? config.secretAccessKey : "";
	if (accessKeyId && secretAccessKey) {
		const region =
			typeof config.region === "string" ? config.region : "us-east-1";
		const stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
		const day = stamp.slice(0, 8);
		const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${emptyHash}\nx-amz-date:${stamp}\n`;
		const canonicalRequest = `GET\n${url.pathname}\n${canonicalQuery}\n${canonicalHeaders}\nhost;x-amz-content-sha256;x-amz-date\n${emptyHash}`;
		const scope = `${day}/${region}/s3/aws4_request`;
		const signingKey = [day, region, "s3", "aws4_request"].reduce(
			(keyBytes, part) => createHmac("sha256", keyBytes).update(part).digest(),
			Buffer.from(`AWS4${secretAccessKey}`),
		);
		const signature = createHmac("sha256", signingKey)
			.update(
				`AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${await sha256(canonicalRequest)}`,
			)
			.digest("hex");
		headers["x-amz-date"] = stamp;
		headers["x-amz-content-sha256"] = emptyHash;
		headers.authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${signature}`;
	}
	await assertPublicTarget(url.toString());
	const response = await fetch(url, {
		headers,
		redirect: "manual",
		signal: AbortSignal.timeout(Number(config.timeoutMs ?? 10000)),
	});
	if (response.status >= 300 && response.status < 400)
		throw new Error(`redirect (${response.status}) not followed`);
	if (!response.ok) throw new Error(`s3 fetch failed: ${response.status}`);
	return response;
};

const s3Credentials = [
	{ key: "endpoint", label: "Endpoint url", required: false },
	{ key: "region", label: "Region", required: false },
	{
		key: "accessKeyId",
		label: "Access key id",
		required: false,
		secret: true,
	},
	{
		key: "secretAccessKey",
		label: "Secret access key",
		required: false,
		secret: true,
	},
];

registerKind({
	id: "s3",
	name: "S3 object (csv)",
	description: "pull a csv object from an s3-compatible bucket",
	configFields: [
		{ key: "bucket", label: "Bucket", required: true },
		{ key: "key", label: "Object key", required: true },
		...s3Credentials,
		{ key: "inlineCsv", label: "Inline csv fallback", required: false },
	],
	pull: async (config) => {
		const inlineCsv =
			typeof config.inlineCsv === "string" ? config.inlineCsv : null;
		const bucket = typeof config.bucket === "string" ? config.bucket : "";
		const key = typeof config.key === "string" ? config.key : "";
		if (!bucket || !key) {
			if (inlineCsv) return parseCsv(inlineCsv);
			throw new Error("config.bucket and config.key are required");
		}
		try {
			return parseCsv(await (await s3Fetch(config, key)).text());
		} catch (error) {
			if (inlineCsv) return parseCsv(inlineCsv);
			throw error;
		}
	},
});

const xmlText = (block: string, tag: string) =>
	block
		.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1]
		?.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&");

export const listS3Objects = async (
	config: Record<string, unknown>,
	prefix: string,
) => {
	const objects: Array<{ key: string; etag: string; lastModified: string }> =
		[];
	let token: string | undefined;
	const maxPages = Number(config.maxPages ?? 100);
	for (let page = 0; page < maxPages; page++) {
		const query: Record<string, string> = { "list-type": "2", prefix };
		if (config.pageSize) query["max-keys"] = String(config.pageSize);
		if (token) query["continuation-token"] = token;
		const xml = await (await s3Fetch(config, "", query)).text();
		for (const block of xml.match(/<Contents>[\s\S]*?<\/Contents>/g) ?? [])
			objects.push({
				key: xmlText(block, "Key") ?? "",
				etag: xmlText(block, "ETag") ?? "",
				lastModified: xmlText(block, "LastModified") ?? "",
			});
		if (xmlText(xml, "IsTruncated") !== "true") break;
		token = xmlText(xml, "NextContinuationToken");
		if (!token) break;
	}
	return objects;
};

const parseObject = (key: string, text: string): Row[] => {
	if (/\.(jsonl|ndjson)$/i.test(key))
		return text
			.split("\n")
			.filter((line) => line.trim())
			.map((line) => JSON.parse(line) as Row);
	if (/\.json$/i.test(key)) {
		const parsed = JSON.parse(text);
		return (Array.isArray(parsed) ? parsed : [parsed]) as Row[];
	}
	return parseCsv(text);
};

const pullPrefix = async (
	config: Record<string, unknown>,
	state: Record<string, unknown>,
) => {
	const bucket = typeof config.bucket === "string" ? config.bucket : "";
	if (!bucket) throw new Error("config.bucket is required");
	const prefix = typeof config.prefix === "string" ? config.prefix : "";
	const pattern =
		typeof config.pattern === "string" && config.pattern
			? safeRegex(config.pattern)
			: /\.(csv|json|jsonl|ndjson)$/i;
	if (!pattern) throw new Error("unsafe or invalid regex pattern");
	const objects = (await listS3Objects(config, prefix))
		.filter((o) => pattern.test(o.key))
		.sort((x, y) => x.key.localeCompare(y.key));
	const incremental = config.incremental !== false;
	const seen = (state.seen ?? {}) as Record<string, string>;
	const changed = objects.some((o) => seen[o.key] && seen[o.key] !== o.etag);
	const removed = Object.keys(seen).some(
		(key) => !objects.some((o) => o.key === key),
	);
	const append =
		incremental && Object.keys(seen).length > 0 && !changed && !removed;
	const wanted = append ? objects.filter((o) => !seen[o.key]) : objects;
	const rows: Row[] = [];
	for (const object of wanted) {
		const text = await (await s3Fetch(config, object.key)).text();
		const parsed = parseObject(object.key, text);
		for (const row of parsed)
			rows.push(
				config.includeKey ? { ...row, _source_key: object.key } : row,
			);
	}
	return {
		rows,
		state: {
			seen: Object.fromEntries(objects.map((o) => [o.key, o.etag])),
		},
		append,
	};
};

registerKind({
	id: "s3-prefix",
	name: "S3 prefix (incremental)",
	description:
		"list every csv or json object under an s3-compatible prefix and append only objects that are new since the last sync",
	capabilities: ["incremental", "pagination"],
	configFields: [
		{ key: "bucket", label: "Bucket", required: true },
		{ key: "prefix", label: "Key prefix", required: false },
		{ key: "pattern", label: "Key regex filter", required: false },
		...s3Credentials,
		{
			key: "incremental",
			label: "Append only new objects",
			required: false,
			type: "boolean",
			default: true,
		},
		{
			key: "includeKey",
			label: "Add a _source_key column",
			required: false,
			type: "boolean",
			default: false,
		},
	],
	pull: async (config) => (await pullPrefix(config, {})).rows,
	pullIncremental: pullPrefix,
});

export const connectorView = (c: Connector) => ({
	id: c.id,
	name: c.name,
	kind: c.kind,
	status: c.status,
	datasetRid: c.datasetRid,
	lastSync: c.lastSync,
	lastError: c.lastError,
	rowCount: c.rowCount,
	createdAt: c.createdAt,
});

export const kindView = (k: ConnectorKind) => ({
	id: k.id,
	name: k.name,
	description: k.description,
	category: k.category ?? null,
	capabilities: k.capabilities ?? [],
	configFields: k.configFields,
});

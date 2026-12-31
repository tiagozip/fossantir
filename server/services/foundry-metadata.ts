import { createHash } from "node:crypto";
import { kvGet, kvSet, pg, transaction } from "../db";
import { requireWrite } from "../lib/access";
import {
	type Field,
	filesOf,
	type Schema,
	schemaOf,
	schemas,
	flush,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";

const readerClass = "com.palantir.foundry.spark.input.ParquetDataFrameReader";
const viewNamespace = "foundry-view-metadata";
const columnNamespace = "foundryColumnMetadata";

type ViewMetadata = Record<string, Record<string, Record<string, unknown>>>;

const columnEntry = (value: Record<string, unknown> | undefined) => ({
	...value,
	typeclasses: Array.isArray(value?.typeclasses) ? value.typeclasses : [],
});

const parseCsv = (text: string) => {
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
		if (c === ",") {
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

const sniff = (values: string[]) => {
	const present = values.filter((value) => value !== "");
	if (!present.length) return "STRING";
	if (present.every((value) => /^-?\d+$/.test(value))) return "INTEGER";
	if (present.every((value) => !Number.isNaN(Number(value)))) return "DOUBLE";
	if (present.every((value) => value === "true" || value === "false"))
		return "BOOLEAN";
	return "STRING";
};

const visibleTransactionRids = (
	datasetRid: string,
	branchId: string,
	endTransactionRid?: string | null,
) => {
	const committed = txnsOf(datasetRid).filter(
		(transaction) =>
			transaction.branchId === branchId && transaction.status === "COMMITTED",
	);
	const endIndex = endTransactionRid
		? committed.findIndex((transaction) => transaction.rid === endTransactionRid)
		: committed.length - 1;
	if (endIndex < 0) return undefined;
	const selected = committed.slice(0, endIndex + 1);
	const snapshot = selected.findLastIndex(
		(transaction) => transaction.type === "SNAPSHOT",
	);
	return new Set(
		selected.slice(Math.max(0, snapshot)).map((transaction) => transaction.rid),
	);
};

const schemaAt = (
	datasetRid: string,
	branchId: string | undefined,
	endTransactionRid?: string | null,
) => {
	const branch = branchId ?? "master";
	if (!endTransactionRid) return schemaOf(datasetRid, branch);
	const visible = visibleTransactionRids(datasetRid, branch, endTransactionRid);
	if (!visible) return undefined;
	const files = filesOf(datasetRid).filter(
		(file) => visible.has(file.transactionRid) && file.path.endsWith(".csv"),
	);
	const file = files.at(-1);
	if (!file) return schemaOf(datasetRid, branch);
	const records = parseCsv(file.content.replace(/^\uFEFF/, ""));
	const header = records.shift() ?? [];
	if (!header.length) return schemaOf(datasetRid, branch);
	const stored = schemaOf(datasetRid, branch);
	if (stored?.fields.map((field) => field.name).join(",") === header.join(","))
		return stored;
	const fields = header.map((name, index) => {
		const values = records.slice(0, 100).map((record) => record[index] ?? "");
		return {
			name,
			type: sniff(values),
			nullable: values.some((value) => value === ""),
		};
	});
	return { datasetRid, branchId: branch, fields } satisfies Schema;
};

const versionOf = (s: Schema) => {
	const h = createHash("sha1").update(JSON.stringify(s.fields)).digest("hex");
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

const toFoundry = (s: Schema) => ({
	fieldSchemaList: s.fields.map((f) => ({
		name: f.name,
		type: f.type,
		nullable: f.nullable,
		customMetadata: {},
	})),
	primaryKey: null,
	dataFrameReaderClass: readerClass,
	customMetadata: { format: "parquet", options: {} },
});

const transactionOf = (s: Schema, endTransactionRid?: string | null) =>
	endTransactionRid ??
	(txnsOf(s.datasetRid)
		.filter(
			(transaction) =>
				transaction.branchId === s.branchId &&
				transaction.status === "COMMITTED",
		)
		.sort((a, b) =>
			(b.closedAt ?? b.startedAt).localeCompare(a.closedAt ?? a.startedAt),
		)[0]?.rid ??
		null);

const entry = (s: Schema, endTransactionRid?: string | null) => ({
	branchId: s.branchId,
	schema: toFoundry(s),
	versionId: versionOf(s),
	transactionRid: transactionOf(s, endTransactionRid),
});

const sorted = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(sorted);
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.entries(value)
			.sort(([a], [b]) => (a < b ? -1 : 1))
			.map(([key, item]) => [key, sorted(item)]),
	);
};

const viewVersion = (metadata: ViewMetadata) => {
	const h = createHash("sha1").update(JSON.stringify(sorted(metadata))).digest("hex");
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

const viewKey = (datasetRid: string, branchId: string, end?: string | null) =>
	end ? `${datasetRid}@${branchId}@${end}` : `${datasetRid}@${branchId}`;

const versionKey = (datasetRid: string, branchId: string, versionId: string) =>
	`${datasetRid}@${branchId}#${versionId}`;

const loadView = async (
	datasetRid: string,
	branchId: string,
	endTransactionRid?: string | null,
	versionId?: string | null,
) => {
	if (versionId)
		return (
			(await kvGet<ViewMetadata>(
				viewNamespace,
				versionKey(datasetRid, branchId, versionId),
			)) ?? {}
		);
	return (await kvGet<ViewMetadata>(viewNamespace, viewKey(datasetRid, branchId, endTransactionRid))) ??
		(await kvGet<ViewMetadata>(viewNamespace, viewKey(datasetRid, branchId))) ??
		{};
};

const headOf = (datasetRid: string, branchId: string) =>
	txnsOf(datasetRid).findLast(
		(transaction) =>
			transaction.branchId === branchId && transaction.status === "COMMITTED",
	)?.rid;

const storeView = async (
	datasetRid: string,
	branchId: string,
	metadata: ViewMetadata,
	endTransactionRid?: string | null,
) => {
	const head = headOf(datasetRid, branchId);
	if (!endTransactionRid || !head || endTransactionRid === head)
		await kvSet(viewNamespace, viewKey(datasetRid, branchId), metadata);
	if (endTransactionRid)
		await kvSet(
			viewNamespace,
			viewKey(datasetRid, branchId, endTransactionRid),
			metadata,
		);
	await kvSet(
		viewNamespace,
		versionKey(datasetRid, branchId, viewVersion(metadata)),
		metadata,
	);
};

const deleteViewVersion = (datasetRid: string, branchId: string, versionId: string) =>
	transaction(async () => {
		const branchKey = viewKey(datasetRid, branchId);
		await pg`select pg_advisory_xact_lock(hashtext(${viewNamespace}), hashtext(${branchKey}))`;
		await pg`delete from kv where namespace = ${viewNamespace} and key = ${versionKey(datasetRid, branchId, versionId)}`;
		const views = await pg`select key, value from kv where namespace = ${viewNamespace} and (key = ${branchKey} or starts_with(key, ${`${branchKey}@`}))`;
		const [previous] = await pg`select value from kv where namespace = ${viewNamespace} and starts_with(key, ${`${branchKey}#`}) order by updated_at desc limit 1`;
		for (const { key } of views.filter((row) => viewVersion(row.value) === versionId)) {
			if (key === branchKey && previous) await kvSet(viewNamespace, key, previous.value);
			else await pg`delete from kv where namespace = ${viewNamespace} and key = ${key}`;
		}
	});

const empty = () => new Response(null, { status: 204 });

const svc: Service = {
	name: "foundry-metadata",
	prefix: "/foundry-metadata/api",
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice("/foundry-metadata/api".length);

		const view = rest.match(
			/^\/metadata\/datasets\/([^/]+)\/branches\/([^/]+)\/view(?:\/(all)|\/namespace\/([^/]+)|\/([^/]+)\/latestid|\/version\/([^/]+))?$/,
		);
		if (view) {
			const datasetRid = decodeURIComponent(view[1]);
			const branchId = decodeURIComponent(view[2]);
			const isAll = Boolean(view[3]);
			const namespace = view[4] ? decodeURIComponent(view[4]) : undefined;
			const latestEnd = view[5] ? decodeURIComponent(view[5]) : undefined;
			const deleteVersion = view[6] ? decodeURIComponent(view[6]) : undefined;
			const end = latestEnd ?? url.searchParams.get("endTransactionRid");
			const versionId = url.searchParams.get("versionId");
			const stored = await loadView(datasetRid, branchId, end, versionId);
			const columns = schemaAt(datasetRid, branchId, end)?.fields;
			const shaped = (name: string) => {
				const values = stored[name] ?? {};
				if (name !== columnNamespace) return values;
				if (!columns)
					return Object.fromEntries(
						Object.entries(values).map(([key, value]) => [key, columnEntry(value)]),
					);
				return Object.fromEntries(
					columns.map((field) => [field.name, columnEntry(values[field.name])]),
				);
			};

			if (method === "GET" && latestEnd)
				return json({ versionId: viewVersion(stored) });

			if (method === "GET" && isAll) {
				return json(
					Object.entries(stored).map(([name]) => ({
						namespace: name,
						metadata: shaped(name),
						versionId: viewVersion(stored),
						endTransactionRid: end ?? transactionOf(schemaOf(datasetRid, branchId) ?? { datasetRid, branchId, fields: [] }),
					})),
				);
			}

			if (method === "GET" && !namespace) {
				const requested = url.searchParams
					.getAll("namespaces")
					.flatMap((value) => value.split(","))
					.filter(Boolean);
				const names = requested.length ? requested : Object.keys(stored);
				return json(
					Object.fromEntries(names.map((name) => [name, shaped(name)])),
				);
			}

			if (method === "GET" && namespace) return json(shaped(namespace));

			if (method === "POST" && namespace) {
				const value = await body();
				if (!value || typeof value !== "object" || Array.isArray(value))
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "Default:InvalidArgument",
						},
						{ status: 400 },
					);
				const previous = stored[namespace] ?? {};
				const next =
					url.searchParams.get("replace") === "true"
						? value
						: { ...previous, ...value };
				await storeView(datasetRid, branchId, { ...stored, [namespace]: next }, end);
				return empty();
			}

			if (method === "DELETE" && deleteVersion) {
				await deleteViewVersion(datasetRid, branchId, deleteVersion);
				return empty();
			}

			return undefined;
		}

		if (
			rest === "/metadata/batch/namespaced-dataset-view-metadatas" &&
			method === "POST"
		) {
			const requests = (await body()) as Array<{
				datasetRid?: string;
				branchId?: string;
				namespace?: string;
				endTransactionRid?: string | null;
				versionId?: string | null;
			}>;
			const entries = await Promise.all(
				(Array.isArray(requests) ? requests : []).map(async (request) => {
					const datasetRid = request.datasetRid ?? "";
					const branchId = request.branchId ?? "master";
					const stored = await loadView(
						datasetRid,
						branchId,
						request.endTransactionRid,
						request.versionId,
					);
					const values = stored[request.namespace ?? ""] ?? {};
					const columns = schemaAt(
						datasetRid,
						branchId,
						request.endTransactionRid,
					)?.fields;
					return {
						key: request,
						value:
							request.namespace !== columnNamespace
								? values
								: Object.fromEntries(
										(columns
											? columns.map((field) => field.name)
											: Object.keys(values)
										).map((name) => [name, columnEntry(values[name])]),
									),
					};
				}),
			);
			return json({ entries });
		}

		if (rest === "/schemas/ping") return json("pong");

		if (rest === "/schemas/batch/schemas" && method === "POST") {
			const keys = (await body()) as Array<{
				datasetRid?: string;
				branchId?: string;
				endTransactionRid?: string | null;
				datasetAndBranchId?: { datasetRid: string; branchId: string };
			}>;
			const entries = (Array.isArray(keys) ? keys : []).map((key) => {
				const dataset = key.datasetAndBranchId ?? key;
				const s = dataset.datasetRid
					? schemaAt(
							dataset.datasetRid,
							dataset.branchId,
							key.endTransactionRid,
						)
					: undefined;
				return { key, value: s ? entry(s, key.endTransactionRid) : null };
			});
			return json({ entries });
		}

		const m = rest.match(
			/^\/schemas\/datasets\/([^/]+)\/branches\/([^/]+)(\/all|\/carryOverSchema)?$/,
		);
		if (!m) return undefined;
		const datasetRid = decodeURIComponent(m[1]);
		const branchId = decodeURIComponent(m[2]);
		const tail = m[3];

		if (tail === "/all" && method === "GET") {
			const s = schemaOf(datasetRid, branchId);
			return json(s ? [entry(s)] : []);
		}

		if (tail === "/carryOverSchema") {
			if (method !== "PUT") return undefined;
			const end = url.searchParams.get("endTransactionRid");
			const s = schemaAt(datasetRid, branchId, end);
			return json({
				transactionRid: s ? transactionOf(s, end) : null,
				versionId: s ? versionOf(s) : null,
				schema: s ? toFoundry(s) : null,
			});
		}

		if (method === "GET") {
			const end = url.searchParams.get("endTransactionRid");
			const s = schemaAt(datasetRid, branchId, end);
			return s ? json(entry(s, end)) : empty();
		}

		if (method === "POST") {
			await requireWrite(datasetRid);
			const b = (await body()) as { fieldSchemaList?: Array<Partial<Field>> };
			const fields: Field[] = (b?.fieldSchemaList ?? []).map((f) => ({
				name: String(f.name ?? ""),
				type: String(f.type ?? "STRING"),
				nullable: f.nullable ?? true,
			}));
			const existing = schemaOf(datasetRid, branchId);
			const next: Schema = { datasetRid, branchId, fields };
			if (existing) existing.fields = fields;
			else schemas.push(next);
			await flush();
			const end = url.searchParams.get("endTransactionRid");
			return json({
				transactionRid: transactionOf(next, end),
				versionId: versionOf(next),
			});
		}

		if (method === "DELETE") {
			await requireWrite(datasetRid);
			const i = schemas.findIndex(
				(s) => s.datasetRid === datasetRid && s.branchId === branchId,
			);
			if (i >= 0) schemas.splice(i, 1);
			await flush();
			return empty();
		}

		return undefined;
	},
};

export default svc;

import { Database } from "bun:sqlite";
import { AccessDeniedError, assertAccess, assertUnionInputsReadable, deniedResponse, rawReadAllowed, visibilityFor } from "../lib/access";
import { byRid, type Field, filesOf, resources, schemaOf } from "../lib/store";
import { json, type Service } from "../router";

const PREFIX = "/fossantir/api/ai";

const sqliteAffinity = (type: string) => {
	const t = type.toUpperCase();
	if (t.includes("INT") || t === "LONG" || t === "SHORT" || t === "BYTE")
		return "INTEGER";
	if (
		t.includes("DOUBLE") ||
		t.includes("FLOAT") ||
		t.includes("DECIMAL") ||
		t.includes("NUMERIC")
	)
		return "REAL";
	if (t === "BOOLEAN") return "INTEGER";
	return "TEXT";
};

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

const coerce = (raw: string, affinity: string) => {
	if (raw === "") return null;
	if (affinity === "INTEGER") {
		const n = Number.parseInt(raw, 10);
		return Number.isNaN(n) ? raw : n;
	}
	if (affinity === "REAL") {
		const n = Number.parseFloat(raw);
		return Number.isNaN(n) ? raw : n;
	}
	return raw;
};

const foundryType = (field: Field | undefined, sample: unknown) => {
	if (field) return field.type.toUpperCase();
	if (typeof sample === "number")
		return Number.isInteger(sample) ? "INTEGER" : "DOUBLE";
	if (typeof sample === "boolean") return "BOOLEAN";
	return "STRING";
};

const datasets = async () => {
	const visible = await visibilityFor();
	return resources.filter((x) => x.type === "dataset" && visible(x.rid));
};

const rowCountOf = (rid: string) => {
	const file = filesOf(rid)[0];
	if (!file) return 0;
	return Math.max(0, parseCsv(file.content).length - 1);
};

const tempName = (rid: string) => `ds_${rid.replace(/[^A-Za-z0-9]/g, "_")}`;

const resolveDatasetRid = (token: string, visible: Awaited<ReturnType<typeof datasets>>) => {
	if (byRid(token)?.type === "dataset") return token;
	return (visible.find((x) => x.name === token) ??
		resources.find((x) => x.type === "dataset" && x.name === token))?.rid;
};

const loadInto = (db: Database, rid: string) => {
	const name = tempName(rid);
	const schema = schemaOf(rid);
	const file = filesOf(rid)[0];
	const csv = file ? parseCsv(file.content) : [];
	const header = csv[0] ?? schema?.fields.map((f) => f.name) ?? [];
	const dataRows = csv.slice(1);
	const affinities = header.map((col) =>
		sqliteAffinity(
			schema?.fields.find((f) => f.name === col)?.type ?? "STRING",
		),
	);
	const cols = header
		.map((col, i) => `"${col.replaceAll('"', '""')}" ${affinities[i]}`)
		.join(", ");
	db.run(`DROP TABLE IF EXISTS "${name}"`);
	db.run(`CREATE TABLE "${name}" (${cols || '"_empty" TEXT'})`);
	if (header.length && dataRows.length) {
		const placeholders = header.map(() => "?").join(", ");
		const insert = db.query(`INSERT INTO "${name}" VALUES (${placeholders})`);
		for (const r of dataRows)
			insert.run(
				...(header.map((_, i) => coerce(r[i] ?? "", affinities[i])) as any[]),
			);
	}
	return { name, schema };
};

const assertReadable = async (rid: string) => {
	await assertAccess(rid);
	await assertUnionInputsReadable(rid);
	if (!rawReadAllowed(rid))
		throw new AccessDeniedError({ allowed: false, resource: rid, operation: "foundry:read-data", reason: "role" });
};

const readable = async (rid: string) => {
	try {
		await assertReadable(rid);
		return true;
	} catch (error) {
		if (error instanceof AccessDeniedError) return false;
		throw error;
	}
};

const runSql = async (rawQuery: string) => {
	const query = rawQuery.trim();
	if (!query) throw new Error("empty query");
	if (!/^\s*(select|with)\b/i.test(query))
		throw new Error("only SELECT queries are allowed");

	const tokens = new Set<string>();
	for (const m of query.matchAll(/`([^`]+)`/g)) tokens.add(m[1]);
	for (const m of query.matchAll(
		/ri\.[A-Za-z0-9._-]*dataset\.[A-Za-z0-9._-]+/g,
	))
		tokens.add(m[0]);
	const visible = await datasets();
	for (const ds of resources)
		if (
			ds.type === "dataset" &&
			new RegExp(
				`\\b${ds.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`,
			).test(query)
		)
			tokens.add(ds.name);

	const resolved = new Map<string, string>();
	for (const token of tokens) {
		const rid = resolveDatasetRid(token, visible);
		if (rid) resolved.set(token, rid);
	}
	for (const rid of new Set(resolved.values())) await assertReadable(rid);

	const db = new Database(":memory:");
	const loaded = new Map<
		string,
		{ name: string; schema: ReturnType<typeof schemaOf> }
	>();
	let rewritten = query;
	for (const [token, rid] of resolved) {
		if (!loaded.has(rid)) loaded.set(rid, loadInto(db, rid));
		const name = loaded.get(rid)?.name;
		rewritten = rewritten
			.split(`\`${token}\``)
			.join(`"${name}"`)
			.split(token)
			.join(`"${name}"`);
	}

	const schemaByCol = new Map<string, Field>();
	for (const { schema } of loaded.values())
		for (const f of schema?.fields ?? []) schemaByCol.set(f.name, f);

	db.run("PRAGMA query_only = ON");
	const stmt = db.query(rewritten);
	const names: string[] = (stmt as any).columnNames ?? [];
	const values = stmt.values() as unknown[][];
	db.close();

	const columns = names.map((name, i) => ({
		name,
		type: foundryType(schemaByCol.get(name), values[0]?.[i]),
	}));
	const rows = values.map((v) =>
		Object.fromEntries(names.map((n, i) => [n, v[i]])),
	);
	return {
		columns,
		rows,
		rowCount: rows.length,
		datasets: [...loaded.values()].map((l) => l.name),
	};
};

const datasetSummary = (rid: string) => {
	const ds = byRid(rid);
	if (!ds) return null;
	const schema = schemaOf(rid);
	return {
		rid,
		name: ds.name,
		description: ds.description ?? null,
		createdAt: ds.createdAt,
		updatedAt: ds.updatedAt,
		rowCount: rowCountOf(rid),
		columns:
			schema?.fields.map((f) => ({
				name: f.name,
				type: f.type,
				nullable: f.nullable,
			})) ?? [],
	};
};

const datasetDetail = (rid: string) => {
	const summary = datasetSummary(rid);
	if (!summary) return null;
	const file = filesOf(rid)[0];
	const csv = file ? parseCsv(file.content) : [];
	const header = csv[0] ?? summary.columns.map((c) => c.name);
	const sample = csv
		.slice(1, 21)
		.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? null])));
	return { ...summary, sampleRows: sample };
};

const manifest = {
	name: "fossantir ai api",
	description:
		"flat rest api over fossantir datasets for ai agents. no conjure envelopes, plain json in and out.",
	baseUrl: PREFIX,
	endpoints: [
		{
			method: "GET",
			path: "/schema",
			summary: "this manifest: every endpoint, its arguments and responses.",
		},
		{
			method: "GET",
			path: "/datasets",
			summary:
				"list every dataset with rid, name, column schema and row count.",
		},
		{
			method: "GET",
			path: "/datasets/{rid}",
			summary:
				"one dataset: schema, row count and up to 20 sample rows. {rid} is the dataset rid.",
		},
		{
			method: "POST",
			path: "/query",
			summary:
				"run a read-only SELECT over the datasets. reference a dataset by its name or rid.",
			body: { sql: "select count(*) from flights" },
			returns: {
				columns: "[{name,type}]",
				rows: "[{col: value}]",
				rowCount: "number",
			},
		},
		{
			method: "POST",
			path: "/search",
			summary: "search resources (folders, projects, datasets) by name.",
			body: { q: "flights" },
			returns: "[{rid,name,type,parent}]",
		},
	],
};

const svc: Service = {
	name: "ai-api",
	prefix: PREFIX,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(PREFIX.length) || "/";

		if (method === "GET" && (rest === "/" || rest === "/schema"))
			return json(manifest);

		if (method === "GET" && rest === "/datasets") {
			const allowed = [];
			for (const d of await datasets())
				if (await readable(d.rid)) allowed.push(datasetSummary(d.rid));
			return json({ datasets: allowed });
		}

		if (method === "GET" && rest.startsWith("/datasets/")) {
			const rid = decodeURIComponent(rest.slice("/datasets/".length));
			if (byRid(rid)?.type !== "dataset" || !(await readable(rid)))
				return json({ error: `unknown dataset: ${rid}` }, { status: 404 });
			return json(datasetDetail(rid));
		}

		if (method === "POST" && rest === "/query") {
			const b = (await body()) as { sql?: string; query?: string };
			const sql = b?.sql ?? b?.query ?? "";
			try {
				return json(await runSql(sql));
			} catch (e) {
				if (e instanceof AccessDeniedError) return deniedResponse(e.decision);
				return json({ error: (e as Error).message }, { status: 400 });
			}
		}

		if (method === "POST" && rest === "/search") {
			const b = (await body()) as { q?: string };
			const q = (b?.q ?? "").trim().toLowerCase();
			const visible = await visibilityFor();
			const results = q
				? resources.filter(
						(x) => visible(x.rid) && x.name.toLowerCase().includes(q),
					)
				: [];
			return json({
				query: q,
				results: results.map((x) => ({
					rid: x.rid,
					name: x.name,
					type: x.type,
					parent: x.parent,
				})),
			});
		}

		return undefined;
	},
};

export default svc;

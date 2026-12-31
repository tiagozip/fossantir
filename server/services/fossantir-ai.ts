import { Database } from "bun:sqlite";
import {
	AccessDeniedError,
	assertAccess,
	assertUnionInputsReadable,
	deniedResponse,
	rawReadAllowed,
	readabilityFor,
} from "../lib/access";
import {
	branchesOf,
	byRid,
	filesOf,
	type Resource,
	resources,
	schemaOf,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";

const PREFIX = "/fossantir/api/ai";
const maxRows = 1000;

const datasets = () => resources.filter((x) => x.type === "dataset");

const parseCsv = (src: string) => {
	const rows: string[][] = [];
	let field = "";
	let row: string[] = [];
	let quoted = false;
	for (let i = 0; i < src.length; i++) {
		const c = src[i];
		if (quoted) {
			if (c !== '"') {
				field += c;
				continue;
			}
			if (src[i + 1] === '"') {
				field += '"';
				i++;
				continue;
			}
			quoted = false;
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
			if (c === "\r" && src[i + 1] === "\n") i++;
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

const affinity = (type: string) => {
	const t = type.toUpperCase();
	if (
		t.includes("INT") ||
		t === "LONG" ||
		t === "SHORT" ||
		t === "BYTE" ||
		t === "BOOLEAN"
	)
		return "INTEGER";
	if (
		t.includes("DOUBLE") ||
		t.includes("FLOAT") ||
		t.includes("DECIMAL") ||
		t.includes("NUMERIC")
	)
		return "REAL";
	return "TEXT";
};

const loadTable = (db: Database, rid: string, name: string) => {
	const schema = schemaOf(rid);
	const file = filesOf(rid)[0];
	const csv = file ? parseCsv(file.content) : [];
	const header = csv[0] ?? schema?.fields.map((f) => f.name) ?? [];
	const kinds = header.map((col) =>
		affinity(schema?.fields.find((f) => f.name === col)?.type ?? "STRING"),
	);
	const quoted = name.replaceAll('"', '""');
	db.run(
		`CREATE TABLE "${quoted}" (${header.map((col, i) => `"${col.replaceAll('"', '""')}" ${kinds[i]}`).join(", ") || '"_empty" TEXT'})`,
	);
	if (!header.length) return;
	const insert = db.query(
		`INSERT INTO "${quoted}" VALUES (${header.map(() => "?").join(", ")})`,
	);
	for (const r of csv.slice(1)) {
		const vals = header.map((_, i) => {
			const raw = r[i] ?? "";
			if (raw === "") return null;
			if (kinds[i] === "TEXT") return raw;
			const n =
				kinds[i] === "INTEGER"
					? Number.parseInt(raw, 10)
					: Number.parseFloat(raw);
			return Number.isNaN(n) ? raw : n;
		});
		insert.run(...(vals as any[]));
	}
};

const assertReadable = async (rid: string) => {
	await assertAccess(rid);
	await assertUnionInputsReadable(rid);
	if (!rawReadAllowed(rid))
		throw new AccessDeniedError({
			allowed: false,
			resource: rid,
			operation: "foundry:read-data",
			reason: "role",
		});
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

const readableDatasets = async () => {
	const canRead = await readabilityFor();
	const allowed = [];
	for (const ds of datasets())
		if (canRead(ds.rid) && (await readable(ds.rid))) allowed.push(ds);
	return allowed;
};

const runSql = async (raw: string, available?: Resource[]) => {
	const query = typeof raw === "string" ? raw.trim().replace(/;+\s*$/, "") : "";
	if (!query) throw new Error("query is required");
	if (!/^(select|with)\b/i.test(query) || query.includes(";"))
		throw new Error(
			"only a single read-only SELECT or WITH statement is allowed",
		);
	const db = new Database(":memory:");
	try {
		for (const ds of available ?? (await readableDatasets()))
			loadTable(db, ds.rid, ds.name);
		db.run("PRAGMA query_only = 1");
		const stmt = db.query(query);
		const columns: string[] = (stmt as any).columnNames ?? [];
		const all = stmt.values() as unknown[][];
		const limited = all.slice(0, maxRows);
		const rows = limited.map((v) =>
			Object.fromEntries(columns.map((c, i) => [c, v[i]])),
		);
		return {
			columns,
			rows,
			rowCount: rows.length,
			truncated: all.length > limited.length,
		};
	} finally {
		db.close();
	}
};

const catalogEntry = (rid: string) => {
	const ds = byRid(rid);
	if (!ds) return null;
	const schema = schemaOf(rid);
	return {
		rid,
		name: ds.name,
		description: ds.description ?? null,
		updatedAt: ds.updatedAt,
		branches: branchesOf(rid).map((b) => b.id),
		transactions: txnsOf(rid).length,
		table: ds.name,
		schema:
			schema?.fields.map((f) => ({
				name: f.name,
				type: f.type,
				nullable: f.nullable,
			})) ?? [],
	};
};

const openapi = () => ({
	openapi: "3.0.3",
	info: {
		title: "fossantir ai api",
		version: "0.1.0",
		description:
			"read-only rest surface over fossantir datasets, built for ai agents. plain json, no conjure envelopes, no auth.",
	},
	servers: [{ url: PREFIX }],
	paths: {
		"/catalog": {
			get: {
				operationId: "getCatalog",
				summary: "list every dataset with its column schema",
				responses: {
					"200": {
						description: "dataset catalog",
						content: {
							"application/json": {
								schema: {
									type: "object",
									properties: {
										datasets: {
											type: "array",
											items: { $ref: "#/components/schemas/Dataset" },
										},
									},
								},
							},
						},
					},
				},
			},
		},
		"/sql": {
			post: {
				operationId: "runSql",
				summary: "run a read-only SELECT over the datasets",
				requestBody: {
					required: true,
					content: {
						"application/json": {
							schema: {
								type: "object",
								required: ["query"],
								properties: {
									query: {
										type: "string",
										description:
											"a single SELECT or WITH statement. each dataset is a table named after the dataset, e.g. SELECT * FROM flights",
									},
								},
							},
						},
					},
				},
				responses: {
					"200": {
						description: "query result as json rows",
						content: {
							"application/json": {
								schema: { $ref: "#/components/schemas/SqlResult" },
							},
						},
					},
					"400": { description: "invalid or rejected query" },
				},
			},
		},
		"/openapi.json": {
			get: {
				operationId: "getOpenapi",
				summary: "this openapi document",
				responses: { "200": { description: "openapi 3 document" } },
			},
		},
		"/tools": {
			get: {
				operationId: "getTools",
				summary: "mcp-style tool manifest for these endpoints",
				responses: { "200": { description: "tool manifest" } },
			},
		},
	},
	components: {
		schemas: {
			Dataset: {
				type: "object",
				properties: {
					rid: { type: "string" },
					name: { type: "string" },
					description: { type: "string", nullable: true },
					table: { type: "string" },
					schema: {
						type: "array",
						items: {
							type: "object",
							properties: {
								name: { type: "string" },
								type: { type: "string" },
								nullable: { type: "boolean" },
							},
						},
					},
				},
			},
			SqlResult: {
				type: "object",
				properties: {
					columns: { type: "array", items: { type: "string" } },
					rows: {
						type: "array",
						items: { type: "object", additionalProperties: true },
					},
					rowCount: { type: "integer" },
					truncated: { type: "boolean" },
				},
			},
		},
	},
});

const toolManifest = () => ({
	tools: [
		{
			name: "fossantir_catalog",
			description:
				"List every fossantir dataset with its rid, name, branches and column schema. Call this first to learn what tables exist before writing SQL.",
			endpoint: { method: "GET", path: `${PREFIX}/catalog` },
			inputSchema: {
				type: "object",
				properties: {},
				additionalProperties: false,
			},
		},
		{
			name: "fossantir_sql",
			description:
				"Run a read-only SQLite SELECT over the fossantir datasets. Each dataset is a table named after the dataset, for example SELECT origin, count(*) FROM flights GROUP BY origin. Returns at most 1000 rows as json objects.",
			endpoint: { method: "POST", path: `${PREFIX}/sql` },
			inputSchema: {
				type: "object",
				properties: {
					query: {
						type: "string",
						description: "a single SELECT or WITH statement",
					},
				},
				required: ["query"],
				additionalProperties: false,
			},
		},
	],
});

const svc: Service = {
	name: "fossantir-ai",
	prefix: PREFIX,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(PREFIX.length) || "/";

		if (method === "GET" && rest === "/catalog")
			return json({
				datasets: (await readableDatasets())
					.map((d) => catalogEntry(d.rid))
					.filter((x) => x !== null),
			});

		if (method === "GET" && rest === "/openapi.json") return json(openapi());

		if (method === "GET" && rest === "/tools") return json(toolManifest());

		if (method === "POST" && rest === "/sql") {
			const b = (await body()) as { query?: string; sql?: string };
			try {
				return json(await runSql(b?.query ?? b?.sql ?? ""));
			} catch (e) {
				if (e instanceof AccessDeniedError) return deniedResponse(e.decision);
				return json({ error: (e as Error).message }, { status: 400 });
			}
		}

		return undefined;
	},
};

export default svc;

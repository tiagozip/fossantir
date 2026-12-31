import { Database } from "bun:sqlite";
import { createPublicKey, createVerify } from "node:crypto";

export type Fake = { url: string; log: string[]; stop: () => void };

export const warehouseDb = (schema: string, upper = false) => {
	const db = new Database(":memory:");
	const c = (n: string) => (upper ? n.toUpperCase() : n);
	db.run(`attach database ':memory:' as "${schema}"`);
	db.run(
		`create table "${schema}"."${c("orders")}" (${c("id")} integer primary key, ${c("name")} text not null, ${c("total")} real, ${c("qty")} integer)`,
	);
	db.run(
		`insert into "${schema}"."${c("orders")}" values (1, 'first', 12.5, 3), (2, 'second', 20, null), (3, 'third', 7.25, 1), (4, 'fourth', 1, 9), (5, 'fifth', 2.5, 2)`,
	);
	db.run(`create table "${schema}"."${c("notes")}" (${c("id")} integer primary key, ${c("body")} text)`);
	return db;
};

const tablesOf = (db: Database, schema: string) =>
	db
		.query(`select name from "${schema}".sqlite_master where type = 'table' order by name`)
		.all() as Array<{ name: string }>;

const columnsOf = (db: Database, schema: string, table: string) =>
	db.query(`pragma "${schema}".table_info("${table}")`).all() as Array<{
		name: string;
		type: string;
		notnull: number;
		pk: number;
	}>;

export const fakeSnowflake = (
	db: Database,
	opts: {
		oauth?: string;
		publicKey?: string;
		account?: string;
		user?: string;
		pageRows?: number;
		asyncFirst?: boolean;
	} = {},
): Fake => {
	const log: string[] = [];
	const pageRows = opts.pageRows ?? 2;
	const results = new Map<string, { rowType: unknown[]; rows: Array<Array<string | null>> }>();
	let counter = 0;
	let polled = 0;

	const respond = (handle: string, partition: number) => {
		const result = results.get(handle);
		if (!result) return Response.json({ message: "unknown handle" }, { status: 404 });
		const parts: Array<Array<Array<string | null>>> = [];
		for (let i = 0; i < result.rows.length; i += pageRows) parts.push(result.rows.slice(i, i + pageRows));
		if (parts.length === 0) parts.push([]);
		return Response.json({
			code: "090001",
			statementHandle: handle,
			resultSetMetaData: {
				numRows: result.rows.length,
				rowType: result.rowType,
				partitionInfo: parts.map((p) => ({ rowCount: p.length })),
			},
			data: parts[partition] ?? [],
		});
	};

	const run = (sql: string) => {
		const upper = (v: unknown) => v;
		if (/typed_sample/.test(sql))
			return {
				rowType: [
					{ name: "N", type: "fixed", scale: 0 },
					{ name: "D", type: "fixed", scale: 2 },
					{ name: "B", type: "boolean" },
					{ name: "DT", type: "date" },
					{ name: "TS", type: "timestamp_ntz", scale: 9 },
					{ name: "TZ", type: "timestamp_tz", scale: 9 },
					{ name: "V", type: "variant" },
					{ name: "R", type: "real" },
				],
				rows: [["42", "12.50", "true", "20454", "1767261600.000000000", "1767261600.000000000 1440", '{"a":1}', "1.5"], [null, null, null, null, null, null, null, null]],
			};
		const info = sql.match(/from "[^"]+"\.information_schema\.(tables|columns) where (.*?)(?: order by|$)/is);
		if (info) {
			if (info[1] === "tables") {
				const only = info[2].match(/table_schema = '([^']+)'/)?.[1];
				const schemas = only ? [only] : ["PUBLIC"];
				const rows = schemas.flatMap((s) => tablesOf(db, s).map((t) => [s, t.name, "BASE TABLE"]));
				return {
					rowType: ["TABLE_SCHEMA", "TABLE_NAME", "TABLE_TYPE"].map((name) => ({ name, type: "text" })),
					rows: rows as Array<Array<string | null>>,
				};
			}
			const schema = info[2].match(/table_schema = '([^']+)'/)?.[1] ?? "PUBLIC";
			const table = info[2].match(/table_name = '([^']+)'/)?.[1] ?? "";
			const rows = columnsOf(db, schema, table).map((c) => [
				c.name,
				/int/i.test(c.type) ? "NUMBER" : /real/i.test(c.type) ? "FLOAT" : "TEXT",
				c.notnull || c.pk ? "NO" : "YES",
				/int/i.test(c.type) ? "0" : null,
			]);
			return {
				rowType: ["COLUMN_NAME", "DATA_TYPE", "IS_NULLABLE", "NUMERIC_SCALE"].map((name) => ({ name, type: name === "NUMERIC_SCALE" ? "fixed" : "text", scale: 0 })),
				rows,
			};
		}
		const stmt = db.query(sql);
		const records = stmt.all() as Array<Record<string, unknown>>;
		const names = stmt.columnNames;
		return {
			rowType: names.map((name) => {
				const sample = records.find((r) => r[name] !== null)?.[name];
				return typeof sample === "number"
					? Number.isInteger(sample)
						? { name: name.toUpperCase(), type: "fixed", scale: 0 }
						: { name: name.toUpperCase(), type: "real" }
					: { name: name.toUpperCase(), type: "text" };
			}),
			rows: records.map((r) => names.map((n) => (upper(r[n]) === null ? null : String(r[n])))),
		};
	};

	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			log.push(`${req.method} ${url.pathname}${url.search}`);
			const auth = req.headers.get("authorization") ?? "";
			const kind = req.headers.get("x-snowflake-authorization-token-type");
			if (kind === "OAUTH") {
				if (auth !== `Bearer ${opts.oauth}`) return Response.json({ message: "bad token" }, { status: 401 });
			} else if (kind === "KEYPAIR_JWT" && opts.publicKey) {
				const [h, c, s] = auth.replace("Bearer ", "").split(".");
				const ok = createVerify("RSA-SHA256").update(`${h}.${c}`).verify(createPublicKey(opts.publicKey), Buffer.from(s ?? "", "base64url"));
				const claims = JSON.parse(Buffer.from(c ?? "", "base64url").toString() || "{}");
				if (!ok || claims.sub !== `${opts.account}.${opts.user}` || !String(claims.iss).startsWith(`${opts.account}.${opts.user}.SHA256:`) || claims.exp <= claims.iat)
					return Response.json({ message: "jwt rejected" }, { status: 401 });
			} else return Response.json({ message: "no auth" }, { status: 401 });

			if (req.method === "POST" && url.pathname === "/api/v2/statements") {
				const body = (await req.json()) as { statement: string; database?: string; parameters?: Record<string, string> };
				if (body.parameters?.MULTI_STATEMENT_COUNT !== "1") return Response.json({ message: "multi statement" }, { status: 400 });
				try {
					const handle = `h${++counter}`;
					results.set(handle, run(body.statement));
					if (opts.asyncFirst && !/information_schema/.test(body.statement) && polled === 0) {
						polled++;
						return Response.json({ code: "333334", statementHandle: handle, statementStatusUrl: `/api/v2/statements/${handle}` }, { status: 202 });
					}
					return respond(handle, 0);
				} catch (e) {
					return Response.json({ code: "001003", message: (e as Error).message }, { status: 422 });
				}
			}
			const m = url.pathname.match(/^\/api\/v2\/statements\/(.+)$/);
			if (m && req.method === "GET") return respond(m[1], Number(url.searchParams.get("partition") ?? 0));
			return new Response("not found", { status: 404 });
		},
	});
	return { url: `http://127.0.0.1:${server.port}`, log, stop: () => server.stop(true) };
};

export const fakeBigquery = (
	db: Database,
	opts: { token?: string; jwtPublicKey?: string; pageRows?: number; slow?: boolean; project?: string; dataset?: string } = {},
): Fake => {
	const log: string[] = [];
	const pageRows = opts.pageRows ?? 2;
	const project = opts.project ?? "proj";
	const dataset = opts.dataset ?? "shop";
	const jobs = new Map<string, { schema: unknown; rows: unknown[][] }>();
	let n = 0;
	let polls = 0;

	const toSql = (sql: string) =>
		sql.replace(/`([^`]+)`\.`([^`]+)`/g, (_m, a: string, b: string) => `"${a.split(".").pop()}"."${b}"`).replace(/`/g, '"');

	const compute = (sql: string) => {
		if (/typed_sample/.test(sql))
			return {
				schema: {
					fields: [
						{ name: "n", type: "INTEGER" },
						{ name: "f", type: "FLOAT" },
						{ name: "b", type: "BOOLEAN" },
						{ name: "ts", type: "TIMESTAMP" },
						{ name: "rec", type: "RECORD", fields: [{ name: "x", type: "INTEGER" }, { name: "y", type: "STRING" }] },
						{ name: "arr", type: "INTEGER", mode: "REPEATED" },
					],
				},
				rows: [["42", "1.5", "true", "1.7672616E9", { f: [{ v: "7" }, { v: "why" }] }, [{ v: "1" }, { v: "2" }]], [null, null, null, null, null, []]],
			};
		const infoTables = sql.match(/`([^`]+)`\.INFORMATION_SCHEMA\.TABLES/i);
		if (infoTables)
			return {
				schema: { fields: [{ name: "table_name", type: "STRING" }, { name: "table_type", type: "STRING" }] },
				rows: tablesOf(db, dataset).map((t) => [t.name, "BASE TABLE"]),
			};
		const infoColumns = sql.match(/INFORMATION_SCHEMA\.COLUMNS where table_name = '([^']+)'/i);
		if (infoColumns)
			return {
				schema: { fields: ["column_name", "data_type", "is_nullable"].map((name) => ({ name, type: "STRING" })) },
				rows: columnsOf(db, dataset, infoColumns[1]).map((c) => [c.name, /int/i.test(c.type) ? "INT64" : /real/i.test(c.type) ? "FLOAT64" : "STRING", c.notnull || c.pk ? "NO" : "YES"]),
			};
		const stmt = db.query(toSql(sql));
		const records = stmt.all() as Array<Record<string, unknown>>;
		const names = stmt.columnNames;
		return {
			schema: {
				fields: names.map((name) => {
					const sample = records.find((r) => r[name] !== null)?.[name];
					return { name, type: typeof sample === "number" ? (Number.isInteger(sample) ? "INTEGER" : "FLOAT") : "STRING" };
				}),
			},
			rows: records.map((r) => names.map((c) => (r[c] === null ? null : String(r[c])))),
		};
	};

	const page = (jobId: string, token: number) => {
		const job = jobs.get(jobId);
		if (!job) return Response.json({ error: { message: "no job" } }, { status: 404 });
		const slice = job.rows.slice(token, token + pageRows);
		const next = token + pageRows < job.rows.length ? String(token + pageRows) : undefined;
		return Response.json({
			jobComplete: true,
			jobReference: { jobId, location: "EU" },
			schema: job.schema,
			rows: slice.map((r) => ({ f: r.map((v) => ({ v })) })),
			pageToken: next,
		});
	};

	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			log.push(`${req.method} ${url.pathname}${url.search}`);
			if (url.pathname === "/token") {
				const jwt = new URLSearchParams(await req.text()).get("assertion") ?? "";
				const [h, c, s] = jwt.split(".");
				const ok = opts.jwtPublicKey && createVerify("RSA-SHA256").update(`${h}.${c}`).verify(createPublicKey(opts.jwtPublicKey), Buffer.from(s ?? "", "base64url"));
				if (!ok) return Response.json({ error: "invalid_grant" }, { status: 400 });
				return Response.json({ access_token: opts.token, expires_in: 3600 });
			}
			if (req.headers.get("authorization") !== `Bearer ${opts.token}`)
				return Response.json({ error: { message: "unauthenticated" } }, { status: 401 });
			const base = `/bigquery/v2/projects/${project}`;
			if (req.method === "GET" && url.pathname === `${base}/datasets`)
				return Response.json({ datasets: [{ datasetReference: { projectId: project, datasetId: dataset } }] });
			if (req.method === "POST" && url.pathname === `${base}/queries`) {
				const body = (await req.json()) as { query: string; useLegacySql: boolean };
				if (body.useLegacySql !== false) return Response.json({ error: { message: "legacy sql" } }, { status: 400 });
				try {
					const jobId = `job${++n}`;
					jobs.set(jobId, compute(body.query));
					if (opts.slow && polls === 0 && !/INFORMATION_SCHEMA/.test(body.query)) {
						polls++;
						return Response.json({ jobComplete: false, jobReference: { jobId, location: "EU" } });
					}
					return page(jobId, 0);
				} catch (e) {
					return Response.json({ error: { message: (e as Error).message } }, { status: 400 });
				}
			}
			const m = url.pathname.match(new RegExp(`^${base}/queries/(.+)$`));
			if (m && req.method === "GET") return page(m[1], Number(url.searchParams.get("pageToken") ?? 0));
			return new Response("not found", { status: 404 });
		},
	});
	return { url: `http://127.0.0.1:${server.port}`, log, stop: () => server.stop(true) };
};

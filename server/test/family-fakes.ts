import { Database } from "bun:sqlite";

export type FakeServer = { url: string; stop: () => void; hits: string[] };

export const sqliteShop = () => {
	const db = new Database(":memory:");
	db.run("attach database ':memory:' as shop");
	db.run(
		"create table shop.orders (id integer primary key, name text not null, total real, placed text)",
	);
	db.run(
		"insert into shop.orders values (1, 'first', 12.5, '2026-01-01 10:00:00'), (2, 'second', 20, '2026-01-02 10:00:00')",
	);
	db.run("create table shop.notes (id integer primary key, body text)");
	return db;
};

const decl = (type: string, notnull: boolean) => {
	const base = /int/i.test(type) ? "Int64" : /real|floa|doub/i.test(type) ? "Float64" : "String";
	return notnull ? base : `Nullable(${base})`;
};

export const fakeClickhouse = (db: Database, token?: string): FakeServer => {
	const hits: string[] = [];
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			if (token && req.headers.get("x-clickhouse-key") !== token)
				return new Response("Code: 516. Authentication failed", { status: 403 });
			const sql = (await req.text()).replace(/\s*FORMAT JSONCompact\s*$/, "");
			hits.push(sql);
			const respond = (meta: Array<{ name: string; type: string }>, data: unknown[][]) =>
				Response.json({ meta, data, rows: data.length });
			if (/from system\.databases/.test(sql))
				return respond([{ name: "name", type: "String" }], [["shop"], ["system"]]);
			if (/from system\.tables/.test(sql)) {
				const rows = db
					.query("select name from shop.sqlite_master where type = 'table' order by name")
					.all() as Array<{ name: string }>;
				return respond(
					[
						{ name: "database", type: "String" },
						{ name: "name", type: "String" },
						{ name: "engine", type: "String" },
					],
					rows.map((r) => ["shop", r.name, "MergeTree"]),
				);
			}
			if (/from system\.columns/.test(sql)) {
				const table = sql.match(/table = '([^']+)'/)?.[1] ?? "";
				const info = db.query(`pragma shop.table_info(${table})`).all() as Array<{
					name: string;
					type: string;
					notnull: number;
					pk: number;
				}>;
				return respond(
					[
						{ name: "name", type: "String" },
						{ name: "type", type: "String" },
					],
					info.map((c) => [c.name, decl(c.type, c.notnull === 1 || c.pk === 1)]),
				);
			}
			try {
				const stmt = db.query(sql.replace(/`/g, '"'));
				const rows = stmt.all() as Array<Record<string, unknown>>;
				const names = stmt.columnNames;
				const meta = names.map((name) => {
					const sample = rows.find((r) => r[name] !== null)?.[name];
					return {
						name,
						type: typeof sample === "number" ? (Number.isInteger(sample) ? "Int64" : "Float64") : "String",
					};
				});
				return respond(
					meta,
					rows.map((r) =>
						names.map((n, i) =>
							meta[i].type === "Int64" && r[n] !== null ? String(r[n]) : r[n],
						),
					),
				);
			} catch (e) {
				return new Response(`Code: 62. ${(e as Error).message}`, { status: 400 });
			}
		},
	});
	return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true), hits };
};

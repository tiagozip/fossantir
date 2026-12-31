import type { Row } from "../connectors";
import {
	type Category,
	type Column,
	ConfigError,
	defineFamily,
	type Entry,
	type FamilyKind,
	type FieldSpec,
	targetOf,
	text,
	toRows,
} from "./core";

export type Session = {
	query: (sql: string) => Promise<Record<string, unknown>[]>;
	close: () => Promise<void>;
};

export type SqlSpec = {
	id: string;
	name: string;
	description: string;
	category: Category;
	fields: FieldSpec[];
	open: (config: Record<string, unknown>) => Promise<Session>;
	quote: (name: string) => string;
	top?: boolean;
	fetchFirst?: boolean;
	backslashEscapes?: boolean;
	testSql?: string;
	list: (
		session: Session,
		config: Record<string, unknown>,
		path: string,
	) => Promise<Entry[]>;
	columns: (
		session: Session,
		config: Record<string, unknown>,
		table: Entry,
	) => Promise<Column[]>;
};

export const sharedSqlFields: FieldSpec[] = [
	{ key: "table", label: "Table", required: false },
	{ key: "query", label: "SQL query", required: false },
	{
		key: "incrementalColumn",
		label: "Incremental column",
		required: false,
		help: "A strictly increasing column. Later syncs only read rows past the highest value seen.",
	},
	{
		key: "rowLimit",
		label: "Row limit",
		required: false,
		type: "number",
		default: 100000,
	},
];

type SqlState = { value: string | number | null; rows: Row[] };

export const literal = (value: string | number, backslash: boolean) => {
	if (typeof value === "number") return String(value);
	const escaped = value.replace(/'/g, "''");
	return `'${backslash ? escaped.replace(/\\/g, "\\\\") : escaped}'`;
};

export const singleStatement = (query: string) => {
	const custom = query.replace(/;\s*$/, "");
	if (!/^\s*(select|with)\b/i.test(custom))
		throw new ConfigError("config.query must be a select statement");
	if (custom.includes(";"))
		throw new ConfigError("config.query must be a single statement");
	return custom;
};

export const findTable = (tables: Entry[], requested: string) => {
	const exact = tables.find((t) => t.path === requested);
	if (exact) return exact;
	const byName = tables.filter((t) => t.name === requested);
	if (byName.length === 1) return byName[0];
	if (byName.length > 1)
		throw new ConfigError(
			`table name ${requested} is ambiguous, use one of ${byName.map((t) => t.path).join(", ")}`,
		);
	throw new ConfigError(`table not found: ${requested}`);
};

export const quoteQualified = (
	spec: Pick<SqlSpec, "quote">,
	table: Entry,
) =>
	table.schema
		? `${spec.quote(table.schema)}.${spec.quote(table.name)}`
		: spec.quote(table.name);

export const defineSql = (
	spec: SqlSpec,
	extra: Partial<Pick<FamilyKind, "incremental">> = {},
) => {
	const allTables = async (
		session: Session,
		config: Record<string, unknown>,
	) => {
		const top = await spec.list(session, config, "");
		const out: Entry[] = [];
		for (const entry of top) {
			if (entry.kind === "directory")
				out.push(...(await spec.list(session, config, entry.path)));
			else out.push(entry);
		}
		return out.filter((e) => e.kind === "table" || e.kind === "view");
	};

	const withSession = async <T>(
		config: Record<string, unknown>,
		run: (session: Session) => Promise<T>,
	) => {
		const session = await spec.open(config);
		try {
			return await run(session);
		} finally {
			await session.close().catch(() => undefined);
		}
	};

	const kind: FamilyKind = {
		id: spec.id,
		name: spec.name,
		description: spec.description,
		category: spec.category,
		configFields: [...spec.fields, ...sharedSqlFields],
		incremental: extra.incremental ?? ((c) => text(c, "incrementalColumn") !== ""),
		test: (config) =>
			withSession(config, async (session) => {
				await session.query(spec.testSql ?? "select 1 as ok");
				return "connected";
			}),
		explore: (config, path) =>
			withSession(config, (session) => spec.list(session, config, path)),
		infer: (config, target) =>
			withSession(config, async (session) => {
				if (target.query) {
					const sql = singleStatement(target.query);
					const rows = await session.query(
						spec.top
							? `select top 20 * from (${sql}) as q`
							: spec.fetchFirst
								? `select * from (${sql}) q fetch first 20 rows only`
								: `select * from (${sql}) as q limit 20`,
					);
					const sample = toRows(rows);
					const names = Object.keys(sample[0] ?? {});
					return names.map((name) => ({
						name,
						nativeType: "",
						type: "STRING",
						nullable: true,
					}));
				}
				if (!target.table) throw new ConfigError("target needs a table or query");
				const tables = await allTables(session, config);
				return spec.columns(session, config, findTable(tables, target.table));
			}),
		read: (config, input) =>
			withSession(config, async (session) => {
				const target = targetOf(config);
				if (target.table && target.query)
					throw new ConfigError("set either config.table or config.query, not both");
				if (!target.table && !target.query)
					throw new ConfigError("config.table or config.query is required");
				const incrementalColumn = text(config, "incrementalColumn");
				let body: string;
				let columns: Column[] | null = null;
				if (target.query)
					body = `(${singleStatement(target.query)})${spec.fetchFirst ? "" : " as"} q`;
				else {
					const tables = await allTables(session, config);
					const entry = findTable(tables, target.table as string);
					body = quoteQualified(spec, entry);
					if (incrementalColumn) columns = await spec.columns(session, config, entry);
				}
				const top = (n: number) => (spec.top ? `top ${n} ` : "");
				const tail = (n: number) =>
					spec.top ? "" : spec.fetchFirst ? ` fetch first ${n} rows only` : ` limit ${n}`;
				if (!incrementalColumn || !input.incremental) {
					const records = await session.query(
						`select ${top(input.limit)}* from ${body}${tail(input.limit)}`,
					);
					return { rows: toRows(records), cursor: null };
				}
				if (columns && !columns.some((c) => c.name === incrementalColumn))
					throw new ConfigError(
						`incremental column not found: ${incrementalColumn}`,
					);
				const state = (input.cursor as SqlState | null) ?? {
					value: null,
					rows: [],
				};
				const room = input.limit - state.rows.length;
				if (room <= 0) return { rows: state.rows, cursor: state };
				const column = spec.quote(incrementalColumn);
				const where =
					state.value === null
						? ""
						: ` where ${column} > ${literal(state.value, spec.backslashEscapes === true)}`;
				const records = await session.query(
					`select ${top(room)}* from ${body}${where} order by ${column} asc${tail(room)}`,
				);
				const fresh = toRows(records);
				if (fresh.length === 0) return { rows: state.rows, cursor: state };
				const last = fresh[fresh.length - 1][incrementalColumn];
				if (last === undefined || last === null)
					throw new ConfigError(
						`incremental column ${incrementalColumn} is not in the result`,
					);
				const rows = [...state.rows, ...fresh];
				return { rows, cursor: { value: last as string | number, rows } satisfies SqlState };
			}),
	};
	return defineFamily(kind);
};

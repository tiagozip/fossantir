import { duckdb } from "../query/connections";

const safeTableFunctions = new Set([
	"range",
	"generate_series",
	"unnest",
	"generate_subscripts",
	"json_each",
	"json_tree",
]);

const pathLike = (name: string) => /[/\\*?]|\.[A-Za-z0-9]{1,8}$/.test(name);

type Parsed = {
	error?: boolean;
	error_message?: string;
	statements?: { node?: Record<string, unknown> }[];
};

const parse = async (sql: string) => {
	const result = await duckdb("SELECT json_serialize_sql(?::VARCHAR)", [sql]);
	const parsed = JSON.parse(String(result.rows[0]?.[0] ?? "{}")) as Parsed;
	if (parsed.error)
		throw new Error(parsed.error_message ?? "query could not be checked");
	return parsed;
};

const check = (parsed: Parsed, tables: Iterable<string>) => {
	const allowed = new Set([...tables].map((name) => name.toLowerCase()));
	const visit = (node: unknown): void => {
		if (!node || typeof node !== "object") return;
		if (Array.isArray(node)) {
			for (const item of node) visit(item);
			return;
		}
		const entry = node as Record<string, unknown>;
		if (entry.type === "TABLE_FUNCTION") {
			const name = String(
				(entry.function as { function_name?: string } | undefined)?.function_name ?? "",
			).toLowerCase();
			if (!safeTableFunctions.has(name))
				throw new Error(`table function ${name} is not allowed in queries`);
		}
		if (entry.type === "BASE_TABLE") {
			const name = String(entry.table_name ?? "");
			if (!allowed.has(name.toLowerCase()) && pathLike(name))
				throw new Error("file access is not allowed in queries");
		}
		for (const value of Object.values(entry)) visit(value);
	};
	visit(parsed);
};

export const assertLocalSqlSafe = async (sql: string, tables: Iterable<string>) =>
	check(await parse(sql), tables);

const collect = (node: unknown, bases: string[][], ctes: string[]): void => {
	if (!node || typeof node !== "object") return;
	if (Array.isArray(node)) {
		for (const item of node) collect(item, bases, ctes);
		return;
	}
	const entry = node as Record<string, unknown>;
	const map = (entry.cte_map as { map?: { key?: string }[] } | undefined)?.map;
	if (Array.isArray(map))
		for (const cte of map) if (cte?.key) ctes.push(String(cte.key).toLowerCase());
	if (entry.type === "TABLE_FUNCTION") {
		const name = String(
			(entry.function as { function_name?: string } | undefined)?.function_name ?? "",
		).toLowerCase();
		if (!safeTableFunctions.has(name))
			throw new Error(`table function ${name} is not allowed in queries`);
	}
	if (entry.type === "BASE_TABLE")
		bases.push(
			[entry.catalog_name, entry.schema_name, entry.table_name]
				.map((part) => String(part ?? ""))
				.filter(Boolean),
		);
	for (const value of Object.values(entry)) collect(value, bases, ctes);
};

export const assertTablesResolved = async (
	sql: string,
	tables: Iterable<string>,
) => {
	const allowed = new Set([...tables].map((name) => name.toLowerCase()));
	const parsed = await parse(sql);
	const bases: string[][] = [];
	const ctes: string[] = [];
	collect(parsed.statements, bases, ctes);
	for (const cte of ctes) allowed.add(cte);
	for (const parts of bases) {
		const qualified = parts.join(".").toLowerCase();
		const bare = String(parts.at(-1) ?? "").toLowerCase();
		if (allowed.has(qualified) || allowed.has(bare)) continue;
		throw new Error(`${parts.join(".")} is not a dataset you can read`);
	}
};

const single = (node: Record<string, unknown> | undefined) =>
	node?.type === "SELECT_NODE" &&
	(node.from_table as { type?: string } | undefined)?.type === "EMPTY" &&
	Array.isArray(node.select_list) &&
	node.select_list.length === 1 &&
	!node.where_clause &&
	!node.having &&
	!node.qualify &&
	!(node.group_expressions as unknown[] | undefined)?.length &&
	!(node.modifiers as unknown[] | undefined)?.length &&
	!Object.keys((node.cte_map as { map?: object } | undefined)?.map ?? {}).length;

export const assertRawExpressionsSafe = async (fragments: string[]) => {
	for (const fragment of new Set(fragments)) {
		const parsed = await parse(`SELECT (${fragment})`);
		if (parsed.statements?.length !== 1 || !single(parsed.statements[0].node))
			throw new Error("custom expressions must be a single expression");
		check(parsed, []);
	}
};

import {
	introspect,
	mysqlKind,
	readRows,
	type SqlDialect,
	sqliteKind,
	testConnection,
} from "../connector-sql";
import { type ConnectorKind, registerKind } from "../connectors";
import {
	type Column,
	defineFamily,
	type Entry,
	type FamilyKind,
	type FieldSpec,
	text,
} from "./core";

const meta = {
	category: "database",
	capabilities: ["test", "explore", "infer", "preview", "full", "incremental"],
};
Object.assign(sqliteKind, meta);
Object.assign(mysqlKind, meta);
registerKind(sqliteKind);
registerKind(mysqlKind);

const wrap = (
	dialect: SqlDialect,
	id: string,
	source: ConnectorKind,
	category: FamilyKind["category"],
	defaultPort?: number,
): FamilyKind => {
	const withPort = (config: Record<string, unknown>) =>
		defaultPort && !config.port ? { ...config, port: defaultPort } : config;
	const tablesOf = async (config: Record<string, unknown>) =>
		introspect(dialect, withPort(config));
	return {
		id,
		name: source.name,
		description: source.description,
		category,
		configFields: source.configFields as FieldSpec[],
		incremental: (config) => text(config, "incrementalColumn") !== "",
		test: async (config) => {
			await testConnection(dialect, withPort(config));
			return "connected";
		},
		explore: async (config) => {
			const tables = await tablesOf(config);
			return tables.map(
				(t): Entry => ({ name: t.name, path: t.name, kind: "table" }),
			);
		},
		infer: async (config, target): Promise<Column[]> => {
			const tables = await tablesOf(config);
			const found = tables.find((t) => t.name === target.table);
			if (!found) throw new Error(`table not found: ${target.table ?? ""}`);
			return found.columns;
		},
		read: async (config, input) => ({
			rows: await readRows(dialect, {
				...withPort(config),
				incrementalColumn: input.incremental
					? config.incrementalColumn
					: undefined,
				rowLimit: input.limit,
			}),
			cursor: null,
		}),
	};
};

export const sqliteFamily = defineFamily(
	wrap("sqlite", "sqlite", sqliteKind, "database"),
	false,
);

export const mysqlFamily = defineFamily(
	wrap("mysql", "mysql", mysqlKind, "database"),
	false,
);

const mariadbSource: ConnectorKind = {
	...mysqlKind,
	id: "mariadb" as ConnectorKind["id"],
	name: "MariaDB",
	description:
		"read a table or select query from a mariadb database over the mysql protocol, optionally incrementally",
};

registerKind(mariadbSource);

export const mariadbFamily = defineFamily(
	wrap("mysql", "mariadb", mariadbSource, "database"),
	false,
);

const mysqlAlias = (
	id: string,
	name: string,
	label: string,
	port: number,
	category: FamilyKind["category"],
) => {
	const source: ConnectorKind = {
		...mysqlKind,
		id: id as ConnectorKind["id"],
		name,
		description: `read a table or select query from ${label} over the mysql protocol, optionally incrementally`,
		category,
		configFields: mysqlKind.configFields.map((f) =>
			f.key === "port" ? { ...f, type: "number", default: port } : f,
		),
		pull: (config) => mysqlKind.pull({ port, ...config }),
	};
	registerKind(source);
	return defineFamily(wrap("mysql", id, source, category, port), false);
};

export const tidbFamily = mysqlAlias("tidb", "TiDB", "a tidb cluster", 4000, "database");
export const singlestoreFamily = mysqlAlias(
	"singlestore",
	"SingleStore",
	"a singlestore cluster",
	3306,
	"warehouse",
);

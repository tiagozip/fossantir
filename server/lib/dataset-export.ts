import { SQL } from "bun";
import { resolveSecret, isSecretRef } from "../query/connections";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import { quoteIdent } from "../query/sql";

export type ExportTarget = { type: "postgres"; connectionString: string; schema: string; table: string };

const identifier = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(value);

export const parseExportTarget = (input: unknown): ExportTarget | undefined => {
	const value = input as Partial<ExportTarget> | null;
	if (value?.type !== "postgres" || !identifier(value.table) || !identifier(value.schema ?? "public") || typeof value.connectionString !== "string" || !isSecretRef(value.connectionString)) return undefined;
	return { type: "postgres", connectionString: value.connectionString, schema: value.schema ?? "public", table: value.table };
};

export const exportSnapshot = async (datasetRid: string, branchId: string, target: ExportTarget) => {
	const result = await execute(scan(datasetRid, undefined, branchId), { maxRows: 0 });
	const columns = result.columns.map(({ name }) => quoteIdent("postgres", name));
	if (!columns.length || columns.includes('"_empty"')) throw new Error("source dataset has no tabular schema");
	const table = `${quoteIdent("postgres", target.schema)}.${quoteIdent("postgres", target.table)}`;
	const connectionString = resolveSecret(target.connectionString);
	if (!connectionString || !/^postgres(?:ql)?:\/\//i.test(connectionString)) throw new Error("export needs a PostgreSQL connection secret");
	const sql = new SQL(connectionString, { max: 1, connectionTimeout: 10 });
	try {
		await sql.begin(async (txn) => {
			await txn.unsafe("set local statement_timeout = '30s'");
			await txn.unsafe(`lock table ${table} in share row exclusive mode`);
			await txn.unsafe(`delete from ${table}`);
			const batchSize = Math.max(1, Math.floor(5000 / columns.length));
			for (let i = 0; i < result.rows.length; i += batchSize) {
				const batch = result.rows.slice(i, i + batchSize);
				const params = batch.map((row, r) => `(${row.map((_, c) => `$${r * columns.length + c + 1}`).join(", ")})`);
				await txn.unsafe(`insert into ${table} (${columns.join(", ")}) values ${params.join(", ")}`, batch.flat());
			}
		});
	} catch {
		throw new Error("could not replace PostgreSQL target snapshot");
	} finally {
		await sql.close();
	}
	return { filesCopied: 0, bytesCopied: 0, rowsCopied: result.rows.length };
};

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { currentUser } from "./current-user";
import { parseCsv, stringifyCsv } from "./csv";
import { DuckDBInstance } from "@duckdb/node-api";
import { assertLocalSqlSafe } from "./sql-guard";
import { compileSpark } from "./spark-sql-compat";

export type WorkbookTable = { columns: string[]; rows: unknown[][] };
export type WorkbookResult = { table?: WorkbookTable; stdout: string; stderr: string; error?: string };

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
const plain = (value: unknown): unknown => {
	if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
	if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
	if (Array.isArray(value)) return value.map(plain);
	if (value && typeof value === "object") return JSON.stringify(value);
	return value;
};

const isolatedSql = async (sql: string, setup: string[]) => {
	const instance = await DuckDBInstance.create(":memory:", {
		enable_external_access: "false",
		autoinstall_known_extensions: "false",
		autoload_known_extensions: "false",
		memory_limit: process.env.FOSSANTIR_DUCKDB_MEMORY ?? "2GB",
	});
	try {
		const connection = await instance.connect();
		try {
			await connection.run("SET TimeZone = 'UTC'");
			await connection.run("SET lock_configuration = true");
			for (const statement of setup) await connection.run(statement);
			if ((await connection.extractStatements(sql)).count !== 1) throw new Error("send exactly one sql statement per query");
			const reader = await connection.runAndReadAll(sql);
			return { columns: reader.columnNames(), rows: (reader.getRowsJson() as unknown[][]).map((row) => row.map(plain)) };
		} finally {
			connection.closeSync();
		}
	} finally {
		instance.closeSync();
	}
};

const literal = (value: unknown) => value == null ? "NULL" : typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "boolean" ? String(value) : `'${String(value).replaceAll("'", "''")}'`;

export const runWorkbookCode = async (
	language: string,
	code: string,
	outputAlias: string,
	inputs: Record<string, WorkbookTable>,
): Promise<WorkbookResult> => {
	if (!identifier.test(outputAlias) || Object.keys(inputs).some((name) => !identifier.test(name))) throw new Error("Workbook aliases must be identifiers");
	if (language === "SQL") {
		const compiled = compileSpark(code);
		if (compiled.kind !== "query") throw new Error("Workbook SQL must be a read-only query");
		const setup = Object.entries(inputs).map(([name, table]) => {
			if (!table.columns.length) throw new Error(`Input ${name} has no columns`);
			const values = table.rows.length ? table.rows.map((row) => `(${row.map(literal).join(",")})`).join(",") : `(${table.columns.map(() => "NULL").join(",")})`;
			return `CREATE TEMP TABLE ${quote(name)} AS SELECT * FROM (VALUES ${values}) AS t(${table.columns.map(quote).join(",")})${table.rows.length ? "" : " WHERE FALSE"}`;
		});
		try {
			await assertLocalSqlSafe(compiled.sql, Object.keys(inputs));
		} catch (error) {
			if (error instanceof Error && /^(table function .+|file access) is not allowed in queries$/.test(error.message)) {
				throw new Error(`Workbook SQL file system operations are disabled; ${error.message}`, { cause: error });
			}
			throw error;
		}
		const result = await isolatedSql(compiled.sql, setup);
		return { table: { columns: result.columns, rows: result.rows }, stdout: "", stderr: "" };
	}
	const mode = process.env.FOSSANTIR_CODE_EXECUTION ?? "admin";
	if (!(mode === "all" || (mode === "admin" && currentUser().isAdmin))) throw new Error("Code execution is disabled for your account");
	const directory = await mkdtemp(join(tmpdir(), "fossantir-workbook-"));
	try {
		let command: string[];
		let stdin: Blob | undefined;
		if (language === "PYTHON") {
			const uv = Bun.which("uv");
			if (!uv) throw new Error("Python workbook execution requires uv");
			stdin = new Blob([JSON.stringify({ inputs, code, outputAlias })]);
			await writeFile(join(directory, "run.py"), `import json,contextlib,sys\nimport pandas as pd\nspec=json.load(sys.stdin)\nscope={name:pd.DataFrame(table['rows'],columns=table['columns']) for name,table in spec['inputs'].items()}\nwith contextlib.redirect_stdout(sys.stderr):\n    exec(compile(spec['code'],'workbook.py','exec'),scope)\nvalue=scope.get(spec['outputAlias'],scope.get('result'))\nif not isinstance(value,pd.DataFrame):\n    raise ValueError('A code node must assign a pandas DataFrame to its output alias or result')\nprint(value.to_json(orient='split',date_format='iso',index=False))\n`);
			command = [uv, "run", "-q", "--with", "pandas", "--with", "numpy", "python", "run.py"];
		} else if (language === "R") {
			const rscript = process.env.FOSSANTIR_RSCRIPT ?? Bun.which("Rscript");
			if (!rscript) throw new Error("R workbook execution requires Rscript");
			const declarations: string[] = [];
			let index = 0;
			for (const [name, table] of Object.entries(inputs)) {
				const file = `input-${index++}.csv`;
				await writeFile(join(directory, file), stringifyCsv([table.columns, ...table.rows.map((row) => row.map((value) => value == null ? "" : String(value)))]));
				declarations.push(`${name} <- read.csv(${JSON.stringify(file)}, check.names=FALSE)`);
			}
			await writeFile(join(directory, "run.R"), `${declarations.join("\n")}\n${code}\nvalue <- if (exists(${JSON.stringify(outputAlias)})) get(${JSON.stringify(outputAlias)}) else get('result')\nif (!is.data.frame(value)) stop('A code node must assign a data.frame to its output alias or result')\nwrite.csv(value, 'output.csv', row.names=FALSE, na='')\n`);
			command = [rscript, "--vanilla", "run.R"];
		} else throw new Error(`Unsupported workbook language ${language}`);
		const proc = Bun.spawn(command, { cwd: directory, stdin: stdin ?? "ignore", stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? directory, LANG: "C.UTF-8", PYTHONDONTWRITEBYTECODE: "1" } });
		const timer = setTimeout(() => proc.kill(), Number(process.env.FOSSANTIR_WORKBOOK_TIMEOUT_MS ?? 120_000));
		try {
			const [stdout, stderr, exit] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
			if (exit !== 0) return { stdout, stderr, error: stderr || `Process exited ${exit}` };
			if (language === "PYTHON") {
				const parsed = JSON.parse(stdout) as { columns: string[]; data: unknown[][] };
				return { table: { columns: parsed.columns, rows: parsed.data }, stdout: "", stderr };
			}
			const [columns = [], ...rows] = parseCsv(await readFile(join(directory, "output.csv"), "utf8"));
			return { table: { columns, rows }, stdout, stderr };
		} finally {
			clearTimeout(timer);
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
};

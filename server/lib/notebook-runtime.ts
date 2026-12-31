import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize, sep } from "node:path";
import { execute } from "../query/executor";
import { sandboxed, sandboxEnv } from "./sandbox";
import { AccessDeniedError, assertAccess, WRITE } from "./access";
import { currentUser } from "./current-user";
import { scan } from "../query/plan";
import {
	branches,
	type Field,
	files,
	isDataset,
	me,
	notifyTransactionCommit,
	now,
	resources,
	scheduleFlush,
	schemas,
	transactions,
} from "./store";

export type CellOutput = { ok: boolean; stdout: string; result?: string; error?: string };
export type PublishedDataset = {
	name: string;
	datasetRid: string;
	transactionRid: string;
	rowCount: number;
	created: boolean;
};

export const codeExecutionAllowed = () => {
	const mode = process.env.FOSSANTIR_CODE_EXECUTION ?? "admin";
	return mode === "all" || (mode === "admin" && currentUser().isAdmin);
};

const timeoutMs = () => Number(process.env.FOSSANTIR_NOTEBOOK_TIMEOUT_MS ?? 60000);
const python = () => process.env.FOSSANTIR_CODE_PYTHON ?? "/usr/bin/python3";
const datasetRef = /\b(?:read_dataset|dataset)\(\s*(["'])([^"'\n]+)\1/g;

const harness = `import ast, contextlib, csv, io, json, os, sys, traceback
cfg = json.load(open(sys.argv[1]))
_published = []

def _load(ref):
    entry = cfg["datasets"].get(ref)
    if entry is None:
        raise KeyError("dataset not found: " + ref)
    with open(entry["csv"], newline="") as handle:
        rows = list(csv.DictReader(handle))
    types = entry["types"]
    def cast(name, value):
        if value == "":
            return None
        kind = types.get(name, "STRING")
        if kind in ("INTEGER", "LONG", "SHORT", "BYTE"):
            return int(value)
        if kind in ("DOUBLE", "FLOAT", "DECIMAL"):
            return float(value)
        if kind == "BOOLEAN":
            return value.lower() == "true"
        return value
    return [{k: cast(k, v) for k, v in row.items()} for row in rows]

def read_dataset(ref):
    rows = _load(ref)
    try:
        import pandas
        return pandas.DataFrame(rows)
    except ImportError:
        return rows

dataset = read_dataset

def list_datasets():
    return sorted(cfg["datasets"].keys())

def publish_dataset(name, rows):
    if hasattr(rows, "to_dict"):
        rows = rows.to_dict(orient="records")
    rows = [dict(row) for row in rows]
    columns = []
    for row in rows:
        for key in row:
            if key not in columns:
                columns.append(key)
    def kind(values):
        present = [v for v in values if v is not None]
        if present and all(isinstance(v, bool) for v in present):
            return "BOOLEAN"
        if present and all(isinstance(v, int) and not isinstance(v, bool) for v in present):
            return "LONG"
        if present and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in present):
            return "DOUBLE"
        return "STRING"
    fields = [{"name": c, "type": kind([r.get(c) for r in rows])} for c in columns]
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\\n")
    writer.writerow(columns)
    for row in rows:
        writer.writerow(["" if row.get(c) is None else ("true" if row.get(c) is True else "false" if row.get(c) is False else row.get(c)) for c in columns])
    _published.append({"name": str(name), "csv": out.getvalue(), "fields": fields, "rowCount": len(rows)})
    return str(name)

ns = {"read_dataset": read_dataset, "dataset": dataset, "list_datasets": list_datasets, "publish_dataset": publish_dataset}
outputs = []
for index, code in enumerate(cfg["cells"]):
    buf = io.StringIO()
    try:
        tree = ast.parse(code, filename="<cell %d>" % index, mode="exec")
        last = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last = ast.Expression(tree.body.pop().value)
            ast.fix_missing_locations(last)
        with contextlib.redirect_stdout(buf):
            if tree.body:
                exec(compile(tree, "<cell %d>" % index, "exec"), ns)
            value = None
            has_value = False
            if last is not None:
                value = eval(compile(last, "<cell %d>" % index, "eval"), ns)
                has_value = True
        outputs.append({"ok": True, "stdout": buf.getvalue(), "result": repr(value) if has_value and value is not None else ""})
    except Exception:
        outputs.append({"ok": False, "stdout": buf.getvalue(), "error": traceback.format_exc()})
        break
json.dump({"cells": outputs, "published": _published}, open(cfg["out"], "w"))
`;

const foundryTypeOf = (type: string) => {
	const name = type.toUpperCase();
	if (/^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UBIGINT|UINTEGER)$/.test(name)) return "LONG";
	if (name === "FLOAT" || name === "REAL" || name === "DOUBLE" || name.startsWith("DECIMAL"))
		return "DOUBLE";
	if (name === "BOOLEAN") return "BOOLEAN";
	return "STRING";
};

const cell = (value: unknown) => {
	if (value === null || value === undefined) return "";
	if (value instanceof Date) return value.toISOString();
	const text = typeof value === "object" ? JSON.stringify(value) : String(value);
	return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const datasetPath = async (rid: string) => {
	const { pathOf } = await import("../services/compass");
	const resource = resources.find((r) => r.rid === rid);
	return resource ? pathOf(resource) : undefined;
};

export const resolveDatasetRef = async (ref: string, parent?: string | null) => {
	if (isDataset(ref)) return ref;
	const wanted = ref.replace(/\/+$/, "");
	const datasets = resources.filter((r) => r.type === "dataset");
	const sibling = datasets.find((r) => r.name === wanted && r.parent === parent);
	if (sibling) return sibling.rid;
	for (const resource of datasets)
		if ((await datasetPath(resource.rid)) === wanted) return resource.rid;
	return datasets.find((r) => r.name === wanted)?.rid;
};

const referencedDatasets = (cells: string[]) =>
	[...new Set(cells.flatMap((code) => [...code.matchAll(datasetRef)].map((m) => m[2])))];

const createOutputDataset = (name: string, parent: string) => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const ts = now();
	resources.push({
		rid,
		name,
		type: "dataset",
		parent,
		createdBy: me.id,
		createdAt: ts,
		updatedAt: ts,
		description: "published from a code workspace notebook",
	});
	branches.push({
		id: "master",
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: ts,
	});
	return rid;
};

const commitSnapshot = (datasetRid: string, csv: string, fields: Field[]) => {
	const rid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	const ts = now();
	transactions.push({
		rid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: "data.csv",
		datasetRid,
		transactionRid: rid,
		sizeBytes: Buffer.byteLength(csv),
		content: csv,
	});
	const schema = schemas.find((s) => s.datasetRid === datasetRid && s.branchId === "master");
	if (schema) schema.fields = fields;
	else schemas.push({ datasetRid, branchId: "master", fields });
	const resource = resources.find((r) => r.rid === datasetRid);
	if (resource) resource.updatedAt = ts;
	notifyTransactionCommit(datasetRid);
	scheduleFlush();
	return rid;
};

export const runNotebook = async (input: {
	cells: string[];
	repoFiles?: Map<string, string>;
	outputParent: string;
}) => {
	if (!codeExecutionAllowed())
		return {
			ok: false,
			cells: [{ ok: false, stdout: "", error: "Code execution is disabled for your account" }] as CellOutput[],
			published: [] as PublishedDataset[],
		};
	const scratch = mkdtempSync(join(tmpdir(), "fossantir-notebook-"));
	const inside = (path: string) => `/workspace/${path.slice(scratch.length + 1)}`;
	try {
		for (const [path, text] of input.repoFiles ?? []) {
			const clean = normalize(path);
			if (clean.startsWith("..") || clean.startsWith(sep)) continue;
			mkdirSync(dirname(join(scratch, clean)), { recursive: true });
			writeFileSync(join(scratch, clean), text);
		}
		const datasets: Record<string, { csv: string; types: Record<string, string> }> = {};
		for (const [index, ref] of referencedDatasets(input.cells).entries()) {
			const rid = await resolveDatasetRef(ref, input.outputParent);
			if (!rid) continue;
			const result = await execute(scan(rid), { branchId: "master", maxRows: 0 }).catch((error) => {
				if (error instanceof AccessDeniedError) return undefined;
				throw error;
			});
			if (!result) continue;
			const csvPath = join(scratch, `.fossantir-input-${index}.csv`);
			const names = result.columns.map((c) => c.name);
			writeFileSync(
				csvPath,
				`${[names, ...(result.rows as unknown[][])].map((row) => row.map(cell).join(",")).join("\n")}\n`,
			);
			datasets[ref] = {
				csv: inside(csvPath),
				types: Object.fromEntries(result.columns.map((c) => [c.name, foundryTypeOf(c.type)])),
			};
		}
		const harnessPath = join(scratch, ".fossantir-harness.py");
		const configPath = join(scratch, ".fossantir-config.json");
		const outPath = join(scratch, ".fossantir-out.json");
		writeFileSync(harnessPath, harness);
		writeFileSync(configPath, JSON.stringify({ cells: input.cells, datasets, out: inside(outPath) }));
		const proc = Bun.spawn(
			sandboxed([python(), "-B", inside(harnessPath), inside(configPath)], { workdir: scratch }),
			{
				env: sandboxEnv(),
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe",
				timeout: timeoutMs(),
				killSignal: "SIGKILL",
			},
		);
		const [stdout, stderr] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		const raw = (() => {
			try {
				if (!lstatSync(outPath).isFile()) return undefined;
				return readFileSync(outPath, "utf8");
			} catch {
				return undefined;
			}
		})();
		if (!raw)
			return {
				ok: false,
				cells: [{ ok: false, stdout, error: stderr || `python exited with ${proc.exitCode ?? proc.signalCode}` }] as CellOutput[],
				published: [] as PublishedDataset[],
			};
		const parsed = JSON.parse(raw) as {
			cells: CellOutput[];
			published: Array<{ name: string; csv: string; fields: Array<{ name: string; type: string }>; rowCount: number }>;
		};
		const published: PublishedDataset[] = [];
		const denied: string[] = [];
		for (const output of parsed.published) {
			const existing = await resolveDatasetRef(output.name, input.outputParent);
			try {
				await assertAccess(existing ?? input.outputParent, WRITE);
			} catch (error) {
				if (!(error instanceof AccessDeniedError)) throw error;
				denied.push(output.name);
				continue;
			}
			const datasetRid = existing ?? createOutputDataset(output.name, input.outputParent);
			const transactionRid = commitSnapshot(
				datasetRid,
				output.csv,
				output.fields.map((f) => ({ name: f.name, type: f.type, nullable: true })),
			);
			published.push({
				name: output.name,
				datasetRid,
				transactionRid,
				rowCount: output.rowCount,
				created: !existing,
			});
		}
		const cells = denied.length
			? [...parsed.cells, { ok: false, stdout: "", error: `no write access to publish ${denied.join(", ")}` }]
			: parsed.cells;
		return { ok: cells.every((c) => c.ok), cells, published };
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
};

export const notebookJson = (cells: string[]) =>
	`${JSON.stringify(
		{
			cells: cells.map((source) => ({
				cell_type: "code",
				execution_count: null,
				metadata: {},
				outputs: [],
				source: source.split(/(?<=\n)/),
			})),
			metadata: { kernelspec: { display_name: "Python 3", language: "python", name: "python3" } },
			nbformat: 4,
			nbformat_minor: 5,
		},
		null,
		1,
	)}\n`;

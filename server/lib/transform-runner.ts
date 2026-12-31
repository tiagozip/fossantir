import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize, sep } from "node:path";
import { kvGet, kvSet } from "../db";
import { activeFiles, connectionOf, execute } from "../query/executor";
import { scan } from "../query/plan";
import { inputBranchOf } from "../services/pipeline-executor";
import { assertPlanReadable } from "./access";
import { recordTransactionCode } from "./code-builds";
import { filesAt, resolve } from "./code-repo";
import {
	outputText,
	type ProviderId,
	releaseOutputs,
	runJob,
	workloadProvider,
} from "./compute";
import { commitCsv, toCsv } from "./dataset-write";
import { unionInputsOf } from "./dataset-view-store";
import { propagateDatasetMarkings } from "./lineage-markings";
import { accessFor } from "./rlp-eval";
import { branches, dataDir, fileData, fileLocation, type Field, isDataset, resources, schemaOf, txnsOf } from "./store";
import { latestStream } from "./streams";

type PlanFile = { name: string; output: string; inputs: string[]; incremental?: boolean };
type OutputColumn = { name: string; type: string; nullable: boolean };
type OutputMeta = OutputColumn[] | { fields: OutputColumn[]; mode: string | null; applicationId?: string };
type SparkInput = { paths: string[]; fields: Field[] };
type IncrementalState = { inputs: Record<string, string> };

const shimDir = join(import.meta.dir, "transform-shim");
const python = () => process.env.FOSSANTIR_CODE_PYTHON ?? "python3";
const timeoutMs = () => Number(process.env.FOSSANTIR_TRANSFORM_TIMEOUT_MS ?? 60000);
const memoryMb = () => process.env.FOSSANTIR_TRANSFORM_MEMORY_MB ?? "1024";
const stderrLimit = 6000;

const foundryTypeOf = (type: string) => {
	const name = type.toUpperCase();
	if (name === "TINYINT" || name === "UTINYINT") return "BYTE";
	if (name === "SMALLINT" || name === "USMALLINT") return "SHORT";
	if (name === "INTEGER" || name === "UINTEGER") return "INTEGER";
	if (/^(BIGINT|HUGEINT|UBIGINT)$/.test(name)) return "LONG";
	if (name === "FLOAT" || name === "REAL") return "FLOAT";
	if (name === "DOUBLE") return "DOUBLE";
	if (name.startsWith("DECIMAL") || name.startsWith("NUMERIC")) return "DECIMAL";
	if (name === "BOOLEAN") return "BOOLEAN";
	if (name.endsWith("[]") || name.startsWith("LIST")) return "ARRAY";
	if (name.startsWith("STRUCT")) return "STRUCT";
	if (name.startsWith("MAP")) return "MAP";
	return "STRING";
};

const nestedTypes = new Set(["ARRAY", "STRUCT", "MAP"]);

const incrementalKey = (datasetRid: string, branch: string) => `${datasetRid}@${branch}`;

const lastCommitted = (rid: string, branch: string) =>
	txnsOf(rid)
		.filter((t) => t.branchId === branch && t.status === "COMMITTED")
		.at(-1)?.rid;

const appendOnlySince = (rid: string, branch: string, since: string) => {
	const committed = txnsOf(rid).filter((t) => t.branchId === branch && t.status === "COMMITTED");
	const at = committed.findIndex((t) => t.rid === since);
	return at !== -1 && committed.slice(at + 1).every((t) => t.type === "APPEND");
};

const datasetPathOf = async (rid: string) => {
	const { pathOf } = await import("../services/compass");
	const resource = resources.find((r) => r.rid === rid);
	return resource ? pathOf(resource) : undefined;
};

const resolveDataset = async (ref: string) => {
	if (isDataset(ref)) return ref;
	const wanted = ref.replace(/\/+$/, "");
	for (const resource of resources) {
		if (resource.type !== "dataset") continue;
		if ((await datasetPathOf(resource.rid)) === wanted) return resource.rid;
	}
	return undefined;
};

const isTransformSource = (path: string) => {
	if (!path.endsWith(".py")) return false;
	const base = path.split("/").at(-1) ?? "";
	return !base.startsWith("test_") && base !== "conftest.py";
};

const safeRelative = (path: string) => {
	const clean = normalize(path);
	if (clean.startsWith("..") || clean.startsWith(sep) || path.endsWith("/")) return undefined;
	return clean;
};

const systemPrefix = /^\/(usr|lib|lib64|bin|sbin)(\/|$)/;

const interpreterRoots = (interpreter: string) => {
	const found = interpreter.includes("/") ? interpreter : Bun.which(interpreter);
	if (!found) return [];
	const roots = new Set<string>();
	for (const path of [found, realpathSync(found)])
		if (!systemPrefix.test(path)) roots.add(dirname(dirname(path)));
	return [...roots];
};

const sandboxed = (command: string[], scratch: string) => {
	const bwrap = Bun.which("bwrap");
	if (!bwrap || process.platform !== "linux") {
		if (process.env.FOSSANTIR_TRANSFORM_UNSANDBOXED === "1") return command;
		throw new Error("python transforms need bubblewrap on Linux, or FOSSANTIR_TRANSFORM_UNSANDBOXED=1 to run them unsandboxed");
	}
	const args = [bwrap, "--unshare-all", "--die-with-parent", "--new-session", "--cap-drop", "ALL"];
	for (const path of ["/usr", "/lib", "/lib64", "/bin", "/sbin"]) if (existsSync(path)) args.push("--ro-bind", path, path);
	for (const root of interpreterRoots(command[0])) args.push("--ro-bind", root, root);
	args.push("--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp");
	args.push("--ro-bind", shimDir, shimDir, "--bind", scratch, scratch, "--chdir", scratch, "--");
	return [...args, ...command];
};

const spawn = async (
	mode: "plan" | "run",
	cwd: string,
	configPath: string,
	spark = false,
) => {
	const command = [
		spark ? process.env.FOSSANTIR_SPARK_PYTHON ?? python() : python(),
		"-B", "-c",
		spark ? "import json,sys; from transforms.distributed import main; main(json.load(open(sys.argv[2])))" : "import transforms.api as t; t._main()",
		mode, configPath,
	];
	const proc = Bun.spawn(
		spark ? command : sandboxed(command, dirname(cwd)),
		{
			cwd,
			env: {
				PATH: process.env.PATH ?? "/usr/bin:/bin",
				PYTHONPATH: shimDir,
				PYTHONDONTWRITEBYTECODE: "1",
				PYTHONUNBUFFERED: "1",
				LANG: "C.UTF-8",
				...(spark ? Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(JAVA_HOME|SPARK_(HOME|CONF_DIR|LOCAL_IP)|PYSPARK_(PYTHON|SUBMIT_ARGS))$/.test(key))) : {}),
				FOSSANTIR_TRANSFORM_MEMORY_MB: memoryMb(),
				FOSSANTIR_TRANSFORM_CPU_S: String(Math.ceil(timeoutMs() / 1000) + 5),
			},
			stdin: "ignore",
			stdout: "ignore",
			stderr: "pipe",
			timeout: timeoutMs(),
			killSignal: "SIGKILL",
		},
	);
	const [stderr] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
	if (proc.exitCode === 0) return;
	const tail = stderr.length > stderrLimit ? stderr.slice(-stderrLimit) : stderr;
	const reason = proc.signalCode
		? `was killed by ${proc.signalCode} after the ${timeoutMs()}ms limit or a resource limit`
		: `exited with code ${proc.exitCode}`;
	throw new Error(`python transform ${reason}\n${tail.trim()}`);
};

export const codeTransformTargets = async (datasetRid: string) => {
	const path = await datasetPathOf(datasetRid);
	return path ? [datasetRid, path] : [datasetRid];
};

export const repoSourcesFor = (
	repoRid: string,
	branch: string,
	targets: string[],
) => {
	const at = resolve(repoRid, branch) ? branch : "HEAD";
	const tree = filesAt(repoRid, at);
	const outputs = targets.map(
		(target) =>
			new RegExp(
				`Output\\(\\s*(["'])${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1`,
			),
	);
	const sources = [...tree].filter(
		([path, text]) =>
			isTransformSource(path) && outputs.some((output) => output.test(text)),
	);
	return { tree, sources: sources.map(([path]) => path) };
};

const requirementFiles = ["requirements.txt", "transforms-python/requirements.txt"];

export const transformRequirements = (tree: Map<string, string>) =>
	requirementFiles.flatMap((path) =>
		(tree.get(path) ?? "")
			.split("\n")
			.map((line) => line.replace(/#.*/, "").trim())
			.filter((line) => line && !line.startsWith("-")),
	);

const shimJob = async (
	mode: "plan" | "run",
	provider: ProviderId,
	name: string,
	tree: Map<string, string>,
	sources: string[],
	targets: string[],
	inputs: Record<string, { csv: string; types: Record<string, string> }>,
) => {
	const files: Record<string, string | { path: string }> = {
		"shim/transforms/api.py": readFileSync(join(shimDir, "transforms", "api.py"), "utf8"),
	};
	for (const [path, text] of tree) {
		const relative = safeRelative(path);
		if (relative) files[`repo/${relative}`] = text;
	}
	const config: Record<string, { csv: string; types: Record<string, string> }> = {};
	for (const [index, [ref, input]] of Object.entries(inputs).entries()) {
		const path = `input-${index}.csv`;
		config[ref] = { csv: path, types: input.types };
		files[path] = { path: input.csv };
	}
	files["run-config.json"] = JSON.stringify({
		repo: "repo",
		files: sources,
		targets,
		inputs: config,
		planFile: "plan.json",
		outFile: "output.csv",
		metaFile: "output.json",
	});
	const job = await runJob(
		{
			label: `transform ${mode} ${name}`,
			workload: "transforms",
			runtime: "python",
			command: ["python3", "-B", "-c", "import transforms.api as t; t._main()", mode, "run-config.json"],
			files,
			requirements: transformRequirements(tree),
			outputs:
				mode === "plan" ? [{ path: "plan.json" }] : [{ path: "output.csv" }, { path: "output.json" }],
			env: {
				PYTHONPATH: "shim",
				PYTHONDONTWRITEBYTECODE: "1",
				FOSSANTIR_TRANSFORM_MEMORY_MB: process.env.FOSSANTIR_REMOTE_TRANSFORM_MEMORY_MB ?? "4096",
				FOSSANTIR_TRANSFORM_CPU_S: "3600",
			},
			resources: { cpu: 2, memoryMb: 8192, timeoutS: 3600 },
		},
		provider,
	);
	try {
		const read = (path: string) => {
			const text = outputText(job.id, path);
			if (text === undefined) throw new Error(`the ${provider} transform job returned no ${path}`);
			return text;
		};
		if (mode === "plan") return { plan: JSON.parse(read("plan.json")) as PlanFile };
		return { csv: read("output.csv"), meta: JSON.parse(read("output.json")) as OutputMeta };
	} finally {
		releaseOutputs(job.id);
	}
};

export const runCodeTransform = async (
	repoRid: string,
	branch: string,
	outputDatasetRid: string,
) => {
	if (!branches.some((b) => b.datasetRid === outputDatasetRid && b.id === branch))
		throw new Error(`dataset ${outputDatasetRid} has no branch ${branch}`);
	const targets = await codeTransformTargets(outputDatasetRid);
	const commit = resolve(repoRid, branch) ?? resolve(repoRid, "HEAD");
	const { tree, sources } = repoSourcesFor(repoRid, commit ?? branch, targets);
	if (!sources.length)
		throw new Error(`no transform writes ${outputDatasetRid} in ${repoRid}`);
	const master = process.env.FOSSANTIR_SPARK_MASTER;
	const spark = Boolean(master);
	const scratchRoot = spark ? process.env.FOSSANTIR_SPARK_SHARED_DIR ?? tmpdir() : tmpdir();
	const scratch = mkdtempSync(join(scratchRoot, "fossantir-transform-"));
	try {
		const repoDir = join(scratch, "repo");
		for (const [path, text] of tree) {
			const relative = safeRelative(path);
			if (!relative) continue;
			mkdirSync(dirname(join(repoDir, relative)), { recursive: true });
			writeFileSync(join(repoDir, relative), text);
		}
		const planFile = join(scratch, "plan.json");
		const planConfig = join(scratch, "plan-config.json");
		writeFileSync(
			planConfig,
			JSON.stringify({ repo: repoDir, files: sources, targets, planFile, master, mode: "plan" }),
		);
		const provider = await workloadProvider("transforms");
		const needsEnv = transformRequirements(tree).length > 0;
		const onCompute = provider !== "local" || needsEnv;
		const plan = !spark && needsEnv
			? ((await shimJob("plan", provider, "plan", tree, sources, targets, {})).plan as PlanFile)
			: await spawn("plan", repoDir, planConfig, spark).then(
					() => JSON.parse(readFileSync(planFile, "utf8")) as PlanFile,
				);

		const inputRids = new Map<string, string>();
		for (const ref of plan.inputs) {
			const rid = await resolveDataset(ref);
			if (!rid)
				throw new Error(`transform ${plan.name} reads ${ref}, which is not a dataset`);
			inputRids.set(ref, rid);
		}
		const stateKey = incrementalKey(outputDatasetRid, branch);
		const previous = plan.incremental
			? await kvGet<IncrementalState>("code-transform-incremental", stateKey)
			: undefined;
		const outputBuilt = txnsOf(outputDatasetRid).some(
			(t) => t.branchId === branch && t.status === "COMMITTED",
		);
		const incremental =
			plan.incremental === true &&
			outputBuilt &&
			previous !== undefined &&
			[...inputRids].every(([ref, rid]) => {
				const since = previous.inputs[ref];
				return since !== undefined && appendOnlySince(rid, inputBranchOf(rid, branch), since);
			});

		const inputs: Record<string, { csv: string; types: Record<string, string> }> = {};
		const sparkInputs: Record<string, SparkInput> = {};
		const processed: Record<string, string> = {};
		for (const [index, [ref, rid]] of [...inputRids].entries()) {
			const last = lastCommitted(rid, inputBranchOf(rid, branch));
			if (last) processed[ref] = last;
			const inputBranch = inputBranchOf(rid, branch);
			const sinceTxnRid = incremental ? previous?.inputs[ref] : undefined;
			const fields = schemaOf(rid, inputBranch)?.fields;
			const dataFiles = spark ? activeFiles(rid, inputBranch, sinceTxnRid) : [];
			if (spark && fields?.length && !connectionOf(rid) && !unionInputsOf(rid, inputBranch) && !latestStream(rid, inputBranch) && !accessFor([rid], rid, inputBranch) && dataFiles.every((file) => /\.csv$/i.test(file.path))) {
				await assertPlanReadable(scan(rid), { branchId: inputBranch });
				const paths = dataFiles.map((file, i) => {
					const path = join(scratch, `input-${index}-${i}.csv`);
					const source = join(dataDir, file.location ?? fileLocation(file));
					if (existsSync(source)) copyFileSync(source, path);
					else writeFileSync(path, fileData(file));
					return path;
				});
				sparkInputs[ref] = { paths, fields };
				continue;
			}
			const result = await execute(scan(rid), {
				branchId: inputBranch,
				sinceTxnRid,
				maxRows: 0,
			});
			const declared = new Map(
				(schemaOf(rid, inputBranchOf(rid, branch))?.fields ?? schemaOf(rid)?.fields ?? []).map(
					(f) => [f.name, f.type.toUpperCase()],
				),
			);
			const csvPath = join(scratch, `input-${index}.csv`);
			writeFileSync(
				csvPath,
				toCsv(
					result.columns.map((c) => c.name),
					result.rows as unknown[][],
				),
			);
			if (spark) sparkInputs[ref] = {
				paths: [csvPath],
				fields: result.columns.map((c) => ({ name: c.name, type: foundryTypeOf(c.type), nullable: true })),
			};
			inputs[ref] = {
				csv: csvPath,
				types: Object.fromEntries(
					result.columns.map((c) => {
						const type = declared.get(c.name);
						return [c.name, type && nestedTypes.has(type) ? type : foundryTypeOf(c.type)];
					}),
				),
			};
		}

		const outFile = join(scratch, "output.csv");
		const metaFile = join(scratch, "output.json");
		const runConfig = join(scratch, "run-config.json");
		writeFileSync(
			runConfig,
			JSON.stringify({ repo: repoDir, files: sources, targets, inputs: spark ? sparkInputs : inputs, outFile, metaFile, master, mode: "run", name: plan.name }),
		);
		const { csv, meta } = spark || !onCompute
			? await spawn("run", repoDir, runConfig, spark).then(() => ({
					csv: spark ? readdirSync(outFile).filter((name) => name.startsWith("part-") && name.endsWith(".csv")).sort().map((name) => readFileSync(join(outFile, name), "utf8")) : readFileSync(outFile, "utf8"),
					meta: JSON.parse(readFileSync(metaFile, "utf8")) as OutputMeta,
				}))
			: ((await shimJob("run", provider, plan.name, tree, sources, targets, inputs)) as {
					csv: string;
					meta: OutputMeta;
				});
		const produced = Array.isArray(meta) ? meta : meta.fields;
		const append = incremental && (Array.isArray(meta) || meta.mode !== "replace");
		const existing = schemaOf(outputDatasetRid, branch)?.fields ?? [];
		const sameColumns =
			existing.length === produced.length && existing.every((f, i) => f.name === produced[i].name);
		const fields = append && sameColumns ? existing : produced;
		propagateDatasetMarkings(outputDatasetRid, inputRids.values());
		const transactionRid = commitCsv(
			outputDatasetRid,
			branch,
			append ? "APPEND" : "SNAPSHOT",
			csv,
			fields,
		);
		if (commit) await recordTransactionCode(transactionRid, { repoRid, commit, filePath: sources[0] });
		if (plan.incremental)
			await kvSet("code-transform-incremental", stateKey, { inputs: processed });
		return {
			transactionRid,
			transform: plan.name,
			...(!Array.isArray(meta) && meta.applicationId ? { applicationId: meta.applicationId } : {}),
			columns: fields.map((f) => f.name),
			mode: append ? "APPEND" : "SNAPSHOT",
		};
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
};

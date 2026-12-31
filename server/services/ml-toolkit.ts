import { kvGet, kvWriter } from "../db";
import { AccessDeniedError, assertAccess, requireWrite } from "../lib/access";
import { filesAt, resolve } from "../lib/code-repo";
import { byRid } from "../lib/store";
import { adapterIds, bindModel } from "../lib/ml/adapters";
import { artifactUrls } from "../lib/ml/artifacts";
import { mlExecutor } from "../lib/ml/executor";
import {
	customAdapterAllowed,
	MlSpecError,
	parseSpec,
	storeUploadedAdapter,
	supportedTasks,
	trainPython,
} from "../lib/ml/training";
import { readTrainingData } from "../lib/ml/studio";
import { packagesFor } from "../lib/ml/packages";
import { mlTrainers } from "../lib/ml/trainers";
import { frameworks, tasks, type TrainingData } from "../lib/ml/types";
import { checkRateLimit } from "../lib/rate-limit";
import { type Ctx, json, type Service } from "../router";
import {
	commitVersion,
	modelVersionsOf,
	registerVersion,
	trainedVersionOf,
	versionView,
} from "./models";

const PREFIX = "/models/api/ml";
const MODEL_RID = /^ri\.models\.main\.model\./;
const RUN_LIMIT = 200;

type MlRunStatus = "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELED";

type MlRun = {
	rid: string;
	status: MlRunStatus;
	modelRid: string;
	modelVersionRid: string | null;
	framework: string;
	task: string;
	spec: Record<string, unknown>;
	datasetRid: string | null;
	repositorySource?: { repositoryRid: string; commitHash: string; path: string };
	rows: number;
	metrics: Record<string, number> | null;
	runner: string;
	computeJobId: string | null;
	error: string | null;
	createdAt: string;
	finishedAt: string | null;
};

const runs = new Map<string, MlRun>();
const controllers = new Map<string, AbortController>();
const tasksInFlight = new Map<string, Promise<void>>();

const saveRuns = kvWriter("ml-toolkit", "runs", () => [...runs.values()]);

const loaded = (async () => {
	const stored = await kvGet<MlRun[]>("ml-toolkit", "runs").catch(
		() => undefined,
	);
	for (const run of stored ?? []) {
		if (run.status === "RUNNING") {
			run.status = "FAILED";
			run.error = "the server restarted while the run was in progress";
			run.finishedAt = new Date().toISOString();
		}
		runs.set(run.rid, run);
	}
})();

const failure = (status: number, name: string, message: string) =>
	json(
		{
			errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT",
			errorName: name,
			errorInstanceId: crypto.randomUUID(),
			parameters: { message },
		},
		{ status },
	);

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

const dataOf = async (body: Record<string, unknown>): Promise<{ data: TrainingData; datasetRid: string | null }> => {
	if (typeof body.datasetRid === "string")
		return { data: await readTrainingData(body.datasetRid), datasetRid: body.datasetRid };
	const raw = body.data;
	if (
		!isRecord(raw) ||
		!Array.isArray(raw.columns) ||
		!Array.isArray(raw.rows) ||
		raw.columns.some((name) => typeof name !== "string") ||
		raw.rows.some((row) => !Array.isArray(row))
	)
		throw new MlSpecError("send datasetRid or data as {columns, rows}");
	return {
		data: { columns: raw.columns as string[], rows: raw.rows as unknown[][] },
		datasetRid: null,
	};
};

const publicRun = (run: MlRun) => run;

const startRun = async (body: Record<string, unknown>, wait: boolean) => {
	let repositorySource: MlRun["repositorySource"];
	let rawSpec = body.spec;
	if (body.repositorySource !== undefined) {
		const source = body.repositorySource;
		if (!isRecord(source) || typeof source.repositoryRid !== "string" || typeof source.path !== "string")
			throw new MlSpecError("repositorySource needs repositoryRid and path");
		if (byRid(source.repositoryRid)?.type !== "code-repository")
			throw new MlSpecError("repositorySource must reference a code repository");
		await assertAccess(source.repositoryRid);
		if (!isRecord(rawSpec) || rawSpec.framework !== "custom" || rawSpec.adapterSource !== undefined)
			throw new MlSpecError("repositorySource requires a custom spec without inline adapterSource");
		const commitHash = resolve(source.repositoryRid, typeof source.ref === "string" ? source.ref : "HEAD");
		if (!commitHash) throw new MlSpecError("repositorySource ref does not exist");
		const adapterSource = filesAt(source.repositoryRid, commitHash).get(source.path);
		if (!source.path.endsWith(".py") || !adapterSource)
			throw new MlSpecError("repositorySource path must name an existing Python file");
		repositorySource = { repositoryRid: source.repositoryRid, commitHash, path: source.path };
		rawSpec = { ...rawSpec, adapterSource };
	}
	const spec = parseSpec(rawSpec);
	const { data, datasetRid } = await dataOf(body);
	const modelRid =
		typeof body.modelRid === "string" && MODEL_RID.test(body.modelRid)
			? body.modelRid
			: `ri.models.main.model.${crypto.randomUUID()}`;
	await requireWrite(modelRid);
	const run: MlRun = {
		rid: `ri.models.main.ml-run.${crypto.randomUUID()}`,
		status: "RUNNING",
		modelRid,
		modelVersionRid: null,
		framework: spec.framework,
		task: spec.task,
		spec: { ...spec, adapterSource: spec.adapterSource ? "[provided]" : undefined },
		datasetRid,
		repositorySource,
		rows: data.rows.length,
		metrics: null,
		runner: mlExecutor().id,
		computeJobId: null,
		error: null,
		createdAt: new Date().toISOString(),
		finishedAt: null,
	};
	runs.set(run.rid, run);
	for (const old of [...runs.values()]
		.filter((item) => item.finishedAt)
		.slice(0, Math.max(0, runs.size - RUN_LIMIT)))
		runs.delete(old.rid);
	const controller = new AbortController();
	controllers.set(run.rid, controller);
	await saveRuns();
	const existing = modelVersionsOf(modelRid).find((item) => item.adapter);
	const task = trainPython(spec, data, {
		name: typeof body.name === "string" ? body.name : `model ${modelRid.split(".").at(-1)?.slice(0, 8)}`,
		datasetRid: existing?.adapter?.artifact.datasetRid,
		signal: controller.signal,
	})
		.then(async (result) => {
			if (run.status === "CANCELED") return;
			const version = await commitVersion(
				registerVersion({
					modelRid,
					runRid: run.rid,
					trainerType: `${spec.framework}:${spec.task}`,
					runner: result.runner ?? run.runner,
					metrics: result.manifest.metrics,
					trainedRows: result.manifest.trainedRows,
					adapter: result.ref,
				}),
			);
			run.modelVersionRid = version.rid;
			run.runner = result.runner ?? run.runner;
			run.computeJobId = result.computeJobId ?? null;
			run.metrics = result.manifest.metrics;
			run.status = "SUCCEEDED";
		})
		.catch((error: unknown) => {
			if (run.status === "CANCELED") return;
			run.status = "FAILED";
			run.error = messageOf(error);
		})
		.then(() => {
			run.finishedAt = new Date().toISOString();
			controllers.delete(run.rid);
			tasksInFlight.delete(run.rid);
			return saveRuns();
		});
	tasksInFlight.set(run.rid, task);
	if (wait) await task;
	return run;
};

export const settleMlRuns = () =>
	Promise.all([...tasksInFlight.values()]).then(() => undefined);

const estimators = () =>
	Object.fromEntries(
		mlTrainers.map((trainer) => [
			trainer.id,
			{ framework: trainer.python.framework, task: trainer.python.task },
		]),
	);

const fileBytes = (value: unknown): Uint8Array | undefined => {
	if (typeof value === "string") return new TextEncoder().encode(value);
	if (isRecord(value) && typeof value.base64 === "string")
		return new Uint8Array(Buffer.from(value.base64, "base64"));
	return undefined;
};

const MAX_UPLOAD = 25_000_000;

const knownTinyModels = [
	"hf-internal-testing/tiny-random-gpt2",
	"hf-internal-testing/tiny-random-bert",
];

const handle = async (ctx: Ctx) => {
	await loaded;
	const limited = checkRateLimit(
		"external",
		ctx.req,
		"rate limit exceeded on /models/api/ml",
	);
	if (limited) return limited;
	const rest = ctx.path.slice(PREFIX.length).replace(/\/+$/, "");
	const parts = rest.split("/").filter(Boolean);
	const [root, id, action] = parts;
	const { method } = ctx;

	if (method === "GET" && root === "frameworks" && !id)
		return json({
			frameworks: frameworks.map((name) => ({
				id: name,
				tasks: supportedTasks[name],
				packages: packagesFor({ framework: name, task: supportedTasks[name][0] }),
			})),
			tasks,
			adapters: adapterIds(),
			executor: mlExecutor().id,
			customAdapters: customAdapterAllowed(),
			trainers: estimators(),
		});

	if (root === "runs") {
		if (method === "GET" && !id)
			return json({
				runs: [...runs.values()]
					.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
					.map(publicRun),
			});
		const run = id ? runs.get(decodeURIComponent(id)) : undefined;
		if (!run) return failure(404, "Default:NotFound", `no run ${id}`);
		if (method === "GET" && !action) return json(publicRun(run));
		if (method === "POST" && action === "cancel") {
			if (run.status === "RUNNING") {
				run.status = "CANCELED";
				run.error = "the run was canceled";
				run.finishedAt = new Date().toISOString();
				controllers.get(run.rid)?.abort();
				await saveRuns();
			}
			return json(publicRun(run));
		}
		return undefined;
	}

	if (method === "POST" && root === "train" && !id) {
		const body = await ctx.body();
		if (!isRecord(body))
			return failure(400, "Default:InvalidArgument", "the body must be an object");
		try {
			const run = await startRun(body, ctx.url.searchParams.get("wait") === "true");
			return json(publicRun(run));
		} catch (error) {
			if (error instanceof AccessDeniedError) throw error;
			return failure(
				400,
				error instanceof MlSpecError ? "Default:InvalidArgument" : "Default:InvalidArgument",
				messageOf(error),
			);
		}
	}

	if (method === "POST" && root === "finetune-specs" && id === "validate") {
		const body = await ctx.body();
		try {
			const spec = parseSpec(isRecord(body) ? { ...body, framework: "transformers", task: "llm-finetune" } : body);
			const baseModel = spec.baseModel ?? knownTinyModels[0];
			return json({
				valid: true,
				spec,
				packages: packagesFor(spec),
				baseModel,
				requiresGpu: spec.gpu === true || !knownTinyModels.includes(baseModel),
				executor: mlExecutor().id,
			});
		} catch (error) {
			return json({ valid: false, error: messageOf(error) }, { status: 400 });
		}
	}

	if (method === "POST" && root === "adapters" && !id) {
		const body = await ctx.body();
		if (!isRecord(body))
			return failure(400, "Default:InvalidArgument", "the body must be an object");
		try {
			const spec = parseSpec(
				{ ...(isRecord(body.spec) ? body.spec : {}), framework: "custom" },
				{ upload: true },
			);
			if (!isRecord(body.files) || !("adapter.py" in body.files))
				throw new MlSpecError("files must include adapter.py");
			const entries: { path: string; bytes: Uint8Array }[] = [];
			let total = 0;
			for (const [path, value] of Object.entries(body.files)) {
				if (path.startsWith("/") || path.split("/").includes("..") || path === "manifest.json")
					throw new MlSpecError(`invalid artifact path ${path}`);
				const bytes = fileBytes(value);
				if (!bytes) throw new MlSpecError(`file ${path} must be a string or {base64}`);
				total += bytes.byteLength;
				entries.push({ path, bytes });
			}
			if (total > MAX_UPLOAD) throw new MlSpecError("the artifact is larger than 25 MB");
			const modelRid =
				typeof body.modelRid === "string" && MODEL_RID.test(body.modelRid)
					? body.modelRid
					: `ri.models.main.model.${crypto.randomUUID()}`;
			await requireWrite(modelRid);
			const existing = modelVersionsOf(modelRid).find((item) => item.adapter);
			const stored = storeUploadedAdapter(spec, entries, {
				name: typeof body.name === "string" ? body.name : `model ${modelRid.split(".").at(-1)?.slice(0, 8)}`,
				datasetRid: existing?.adapter?.artifact.datasetRid,
			});
			const version = await commitVersion(
				registerVersion({
					modelRid,
					runRid: "",
					trainerType: "custom:adapter",
					runner: "uploaded",
					metrics: {},
					trainedRows: 0,
					adapter: stored.ref,
				}),
			);
			return json({ modelRid, modelVersionRid: version.rid, version: versionView(version) });
		} catch (error) {
			if (error instanceof AccessDeniedError) throw error;
			return failure(400, "Default:InvalidArgument", messageOf(error));
		}
	}

	if (root === "versions" && id && method === "GET") {
		const version = trainedVersionOf(decodeURIComponent(id));
		if (!version) return failure(404, "Default:NotFound", `no version ${id}`);
		if (!action) return json(versionView(version));
		if (action === "artifact")
			return json({
				modelVersionRid: version.rid,
				files: version.adapter ? artifactUrls(version.adapter.artifact) : [],
			});
		if (action === "schema" || action === "metadata") {
			try {
				const bound = await bindModel(version);
				return json(
					action === "schema"
						? { adapter: bound.adapterId, ...bound.schema }
						: { adapter: bound.adapterId, ...bound.metadata },
				);
			} catch (error) {
				return failure(400, "Default:InvalidArgument", messageOf(error));
			}
		}
	}
	return undefined;
};

export const mlToolkit = {
	name: "ml-toolkit",
	prefix: PREFIX,
	handle,
} satisfies Service;

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	outputText,
	releaseOutputs,
	runJob as runComputeJob,
	workloadProvider,
} from "../lib/compute";
import { workerBundle } from "../lib/compute/bundle";
import { authorize, deniedResponse, readabilityFor, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import {
	branches,
	files,
	isDataset,
	notifyTransactionCommit,
	now,
	schemas,
	transactions,
} from "../lib/store";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { type Ctx, json, type Service } from "../router";
import models, { trainedArtifactOf } from "./models";
import { foundryType } from "./pipeline-executor";

type JobStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELED";

type Job = {
	rid: string;
	modelRid: string;
	modelVersionRid: string | null;
	inputDatasetRid: string;
	branch: string;
	outputDatasetRid: string;
	featureMapping: Record<string, string>;
	outputColumn: string;
	chunkSize: number;
	status: JobStatus;
	rowsTotal: number;
	rowsProcessed: number;
	progress: number;
	transactionRid: string | null;
	computeJobId?: string;
	error: string | null;
	createdAt: string;
	startedAt: string | null;
	finishedAt: string | null;
	createdBy: string;
};

type Resolved = {
	versionRid: string;
	features: string[];
	task: string;
};

const prefix = "/foundry-ml-live/api/batchInference";
const defaultChunk = 1000;
const maxChunk = 10_000;

const state = persistentMap<string, Job>("ml-batch-inference", "jobs").then(
	(loaded) => {
		for (const job of loaded.map.values()) {
			if (job.status !== "QUEUED" && job.status !== "RUNNING") continue;
			job.status = "FAILED";
			job.error = "the server restarted while the job was in progress";
			job.finishedAt = now();
		}
		return loaded;
	},
);

const tasks = new Map<string, Promise<void>>();
const canceled = new Set<string>();

export const settleBatchInference = () =>
	Promise.all([...tasks.values()]).then(() => undefined);

const failure = (status: number, name: string, message: string) =>
	json(
		{
			errorCode:
				status === 404
					? "NOT_FOUND"
					: status === 409
						? "CONFLICT"
						: "INVALID_ARGUMENT",
			errorName: `FoundryMlLive:${name}`,
			errorInstanceId: crypto.randomUUID(),
			parameters: { message },
		},
		{ status },
	);

const text = (value: unknown) =>
	typeof value === "string" && value.trim() ? value.trim() : undefined;

const callModels = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await models.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload ?? {},
	});
	return response as Response;
};

const resolveVersion = async (
	modelRid: string,
	versionRid: string | null,
): Promise<Resolved> => {
	const response = await callModels(
		`/models/api/models/${encodeURIComponent(modelRid)}/versions`,
		"GET",
	);
	const listing = (await response.json()) as {
		values?: { rid: string; features?: string[]; task?: string }[];
	};
	const trained = (listing.values ?? []).filter((v) =>
		Array.isArray(v.features),
	);
	const picked = versionRid
		? trained.find((v) => v.rid === versionRid)
		: trained.at(-1);
	if (!picked)
		throw new Error(
			versionRid
				? `model ${modelRid} has no trained version ${versionRid}`
				: `model ${modelRid} has no trained versions`,
		);
	return {
		versionRid: picked.rid,
		features: picked.features ?? [],
		task: picked.task ?? "regression",
	};
};

const csvCell = (value: unknown) => {
	if (value === null || value === undefined) return "";
	const cell =
		typeof value === "object" ? JSON.stringify(value) : String(value);
	return /[",\n\r]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
};

const commitSnapshot = (
	job: Job,
	names: string[],
	types: string[],
	rows: unknown[][],
) => {
	const csv = `${[names, ...rows].map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
	const rid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	const ts = now();
	transactions.push({
		rid,
		datasetRid: job.outputDatasetRid,
		branchId: job.branch,
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: "data.csv",
		datasetRid: job.outputDatasetRid,
		transactionRid: rid,
		sizeBytes: Buffer.byteLength(csv),
		content: csv,
	});
	const fields = names.map((name, index) => ({
		name,
		type: types[index],
		nullable: rows.some((row) => row[index] === null || row[index] === ""),
	}));
	const schema = schemas.find(
		(s) => s.datasetRid === job.outputDatasetRid && s.branchId === job.branch,
	);
	if (schema) schema.fields = fields;
	else
		schemas.push({
			datasetRid: job.outputDatasetRid,
			branchId: job.branch,
			fields,
		});
	notifyTransactionCommit(job.outputDatasetRid);
	return rid;
};

class Canceled extends Error {}

const runJob = async (job: Job, save: () => Promise<unknown>) => {
	const stop = () => {
		if (canceled.has(job.rid)) throw new Canceled();
	};
	job.status = "RUNNING";
	job.startedAt = now();
	await save();
	stop();
	const model = await resolveVersion(job.modelRid, job.modelVersionRid);
	job.modelVersionRid = model.versionRid;
	const total = await execute(
		{
			kind: "aggregate",
			input: scan(job.inputDatasetRid),
			groupBy: [],
			metrics: [{ name: "n", fn: "count" }],
		},
		{ branchId: job.branch },
	);
	job.rowsTotal = Number(total.rows[0]?.[0] ?? 0);
	if (!job.rowsTotal) throw new Error("the input dataset has no rows");
	await save();

	const provider = await workloadProvider("batch-inference");
	const scratch = provider === "local" ? undefined : mkdtempSync(join(tmpdir(), "fossantir-batch-"));
	const rowsFile = scratch ? join(scratch, "rows.ndjson") : "";
	let names: string[] = [];
	let types: string[] = [];
	let columnOf: number[] = [];
	const output: unknown[][] = [];
	for (let offset = 0; offset < job.rowsTotal; offset += job.chunkSize) {
		stop();
		const chunk = await execute(
			limit(scan(job.inputDatasetRid), job.chunkSize, offset),
			{ branchId: job.branch, maxRows: 0 },
		);
		if (!chunk.rows.length) break;
		if (!names.length) {
			const inputNames = chunk.columns.map((c) => c.name);
			const missing = model.features.flatMap((feature) => {
				const column = job.featureMapping[feature] ?? feature;
				return inputNames.includes(column) ? [] : [column];
			});
			if (missing.length)
				throw new Error(
					`input dataset ${job.inputDatasetRid} is missing columns: ${missing.join(", ")}`,
				);
			if (inputNames.includes(job.outputColumn))
				throw new Error(
					`output column ${job.outputColumn} already exists in the input dataset`,
				);
			names = [...inputNames, job.outputColumn];
			types = [
				...chunk.columns.map((c) => foundryType(c.type)),
				model.task === "classification" ? "STRING" : "DOUBLE",
			];
			columnOf = model.features.map((feature) =>
				inputNames.indexOf(job.featureMapping[feature] ?? feature),
			);
		}
		if (provider !== "local") {
			appendFileSync(
				rowsFile,
				chunk.rows.map((row) => `${JSON.stringify(columnOf.map((column) => row[column]))}\n`).join(""),
			);
			for (const row of chunk.rows) output.push(row);
			continue;
		}
		const response = await callModels(
			`/models/api/models/${encodeURIComponent(job.modelRid)}/predict`,
			"POST",
			{
				modelVersionRid: model.versionRid,
				rows: chunk.rows.map((row) =>
					Object.fromEntries(
						model.features.map((feature, index) => [
							feature,
							row[columnOf[index]],
						]),
					),
				),
			},
		);
		const result = (await response.json()) as {
			predictions?: unknown[];
			parameters?: { message?: string };
		};
		if (!response.ok || !result.predictions)
			throw new Error(
				result.parameters?.message ?? `prediction failed at row ${offset}`,
			);
		chunk.rows.forEach((row, index) => {
			output.push([...row, result.predictions?.[index] ?? null]);
		});
		job.rowsProcessed = output.length;
		job.progress = Math.min(1, output.length / job.rowsTotal);
		await save();
	}
	stop();
	if (provider !== "local") {
		const artifact = trainedArtifactOf(model.versionRid);
		if (!artifact) throw new Error(`model version ${model.versionRid} has no trained artifact`);
		const remote = await runComputeJob(
			{
				label: `batch inference ${job.rid}`,
				workload: "batch-inference",
				runtime: "node",
				command: ["node", "predict.mjs"],
				files: {
					"predict.mjs": await workerBundle("predict-worker"),
					"model.json": JSON.stringify({ model: artifact, columns: model.features }),
					"rows.ndjson": { path: rowsFile },
				},
				outputs: [{ path: "predictions.ndjson" }],
				resources: { cpu: 2, memoryMb: 4096, timeoutS: 3600 },
			},
			provider,
		).finally(() => rmSync(scratch as string, { recursive: true, force: true }));
		job.computeJobId = remote.id;
		const predictions = (outputText(remote.id, "predictions.ndjson") ?? "")
			.split("\n")
			.filter(Boolean)
			.map((line) => JSON.parse(line) as unknown);
		releaseOutputs(remote.id);
		if (predictions.length !== output.length)
			throw new Error(`the ${provider} inference job returned ${predictions.length} predictions for ${output.length} rows`);
		output.forEach((row, index) => {
			output[index] = [...row, predictions[index] ?? null];
		});
		job.rowsProcessed = output.length;
	}
	stop();
	job.transactionRid = commitSnapshot(job, names, types, output);
	job.progress = 1;
	job.status = "SUCCEEDED";
};

const launch = async (job: Job, save: () => Promise<unknown>) => {
	await runJob(job, save).catch((error) => {
		if (error instanceof Canceled) {
			job.status = "CANCELED";
			return;
		}
		job.status = "FAILED";
		job.error = error instanceof Error ? error.message : String(error);
	});
	job.finishedAt = now();
	canceled.delete(job.rid);
	await save();
};

const validate = (body: Record<string, unknown>) => {
	const modelRid = text(body.modelRid);
	const inputDatasetRid = text(body.inputDatasetRid);
	const outputDatasetRid = text(body.outputDatasetRid);
	const outputColumn = text(body.outputColumn);
	if (!modelRid) return "modelRid is required";
	if (!inputDatasetRid) return "inputDatasetRid is required";
	if (!outputDatasetRid) return "outputDatasetRid is required";
	if (!outputColumn) return "outputColumn is required";
	const branch = text(body.branch) ?? "master";
	if (!isDataset(inputDatasetRid))
		return `input dataset ${inputDatasetRid} does not exist`;
	if (!isDataset(outputDatasetRid))
		return `output dataset ${outputDatasetRid} does not exist`;
	if (
		!branches.some((b) => b.datasetRid === outputDatasetRid && b.id === branch)
	)
		return `dataset ${outputDatasetRid} has no branch ${branch}`;
	const mapping = body.featureMapping;
	if (
		mapping !== undefined &&
		(typeof mapping !== "object" ||
			mapping === null ||
			Array.isArray(mapping) ||
			Object.values(mapping).some((v) => typeof v !== "string"))
	)
		return "featureMapping must map feature names to column names";
	const chunkSize = Number(body.chunkSize ?? defaultChunk);
	if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > maxChunk)
		return `chunkSize must be an integer between 1 and ${maxChunk}`;
	return {
		modelRid,
		modelVersionRid: text(body.versionRid) ?? null,
		inputDatasetRid,
		branch,
		outputDatasetRid,
		featureMapping: (mapping ?? {}) as Record<string, string>,
		outputColumn,
		chunkSize,
	};
};

export default {
	name: "ml-batch-inference",
	prefix,
	async handle(ctx: Ctx) {
		const { map, save } = await state;
		const path = ctx.path.slice(prefix.length).replace(/\/+$/, "");
		const user = currentUser();
		const readable = await readabilityFor(user);
		const sees = (job: Job) =>
			job.createdBy === user.id ||
			(readable(job.inputDatasetRid) && readable(job.outputDatasetRid));
		if (path === "" && ctx.method === "GET")
			return json({
				values: [...map.values()].filter(sees).reverse(),
				nextPageToken: null,
			});
		if (path === "" && ctx.method === "POST") {
			const checked = validate(
				((await ctx.body()) ?? {}) as Record<string, unknown>,
			);
			if (typeof checked === "string")
				return failure(400, "InvalidBatchInferenceJob", checked);
			const writable = await authorize(checked.outputDatasetRid, WRITE);
			if (!writable.allowed) return deniedResponse(writable);
			const job: Job = {
				...checked,
				rid: `ri.foundry-ml-live.main.batch-inference-job.${crypto.randomUUID()}`,
				status: "QUEUED",
				rowsTotal: 0,
				rowsProcessed: 0,
				progress: 0,
				transactionRid: null,
				error: null,
				createdAt: now(),
				startedAt: null,
				finishedAt: null,
				createdBy: currentUser().id,
			};
			map.set(job.rid, job);
			await save();
			const snapshot = { ...job };
			const task = launch(job, save).finally(() => tasks.delete(job.rid));
			tasks.set(job.rid, task);
			return json(snapshot);
		}
		const match = path.match(/^\/([^/]+)(\/cancel)?$/);
		if (!match)
			return failure(404, "EndpointNotFound", `${ctx.method} ${ctx.path}`);
		const job = map.get(decodeURIComponent(match[1]));
		if (!job || !sees(job))
			return failure(404, "JobNotFound", "batch inference job not found");
		if (!match[2] && ctx.method === "GET") return json(job);
		if (match[2] && ctx.method === "POST") {
			if (job.status !== "QUEUED" && job.status !== "RUNNING")
				return failure(409, "JobNotCancelable", `job is already ${job.status}`);
			if (job.createdBy !== user.id) {
				const allowed = await authorize(job.outputDatasetRid, WRITE);
				if (!allowed.allowed) return deniedResponse(allowed);
			}
			canceled.add(job.rid);
			await tasks.get(job.rid);
			return json(job);
		}
		return failure(404, "EndpointNotFound", `${ctx.method} ${ctx.path}`);
	},
} satisfies Service;

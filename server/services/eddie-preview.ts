import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { translateGraph } from "../lib/pbx-translate";
import { duckdb } from "../query/connections";
import { execute } from "../query/executor";
import type { Plan } from "../query/plan";
import { json, type Service } from "../router";

type Input = Record<string, any>;
type Job = { owner: string; result: Input; createdAt: string };
const prefix = "/eddie/api/preview";
const namespace = "eddie-preview-jobs";
const success = (value: unknown) => ({ type: "success", success: value });
const invalid = () => json({ errorName: "Default:InvalidArgument" }, 400);
const branchOf = (branch: Input | string | undefined): string => {
	if (typeof branch === "string") return branch;
	if (!branch || branch.type === "main") return "master";
	return branch.branchName?.branchName ?? branch.branchName ?? branch.branchId ?? "master";
};
const planFor = async (input: Input): Promise<Plan> => {
	if (typeof input.datasetRid === "string") return { kind: "scan", dataset: input.datasetRid };
	if (!input.pipeline || !input.nodeToPreview) throw new Error("pipeline and nodeToPreview are required");
	const node = input.nodeToPreview;
	const target = node.type === "target"
		? input.pipeline.targets?.find((target: Input) => target.id === node.target)
		: undefined;
	const transformId = Array.isArray(node.transform) ? node.transform[0] : node.transform?.id ?? node.transform;
	const source = target?.source ?? (node.type === "transform" && typeof transformId === "string"
		? { type: "transform", transform: { instantiatedTransformId: transformId, outputParameterId: node.transform?.outputId ?? "dataset" } }
		: undefined);
	if (!source) throw new Error("preview node not found");
	const plans = await translateGraph({
		...input.pipeline,
		targets: [{ id: "preview", datasetRid: "preview", source }],
	});
	if (!plans[0]) throw new Error("preview plan not found");
	return plans[0].plan;
};
const evaluationInput = (input: Input): Input => {
	const spec = input.evaluation;
	const definition = spec?.evaluation;
	const eddie = definition?.eddie;
	const runtime = spec?.runtimeParameters;
	if (definition?.type !== "eddie" || !eddie || !runtime || !input.pipeline) throw new Error("invalid evaluation specification");
	if (!Array.isArray(eddie.evaluators) || eddie.evaluators.length || !Array.isArray(eddie.outputColumns) || eddie.outputColumns.length || Object.keys(runtime.inputMappings ?? {}).length || Object.keys(eddie.subgraphLocator?.inputs ?? {}).length || Object.keys(input.metInputs ?? {}).length)
		throw new Error("evaluation evaluators, output columns and mapped inputs are not supported");
	const node = input.nodeToPreview;
	const output = eddie.subgraphLocator?.outputs;
	const selected = node?.type === "transform" ? { id: node.transform } :
		node?.type === "datasetTarget" && output?.type === "single" && output.single?.type === "transform" ? output.single.transform : undefined;
	if (typeof selected?.id !== "string" || (selected.outputId != null && selected.outputId !== "dataset")) throw new Error("unsupported evaluation output");
	return { pipeline: input.pipeline, nodeToPreview: { type: "transform", transform: selected }, branch: runtime.branch };
};
const tableResult = (result: Awaited<ReturnType<typeof execute>>) => ({
	results: {
		dataset: {
			type: "tabular",
			tabular: {
				header: result.columns.map((column) => {
					const types: Record<string, string> = { VARCHAR: "string", BIGINT: "long", INT: "integer", INTEGER: "integer", DOUBLE: "double", FLOAT: "float", BOOLEAN: "boolean", TIMESTAMP: "timestamp", DATE: "date" };
					const type = types[column.type.toUpperCase()] ?? "string";
					return { name: column.name, type: { types: [{ physicalType: { type, [type]: {} } }] } };
				}),
				rows: result.rows,
			},
		},
	},
});
const ownedJob = async (id: string) => {
	const job = await kvGet<Job>(namespace, id);
	return job && job.owner === currentUser().id ? job : undefined;
};
const svc: Service = {
	name: "eddie-preview",
	prefix,
	handle: async ({ method, path, body }) => {
		if (method !== "POST") return undefined;
		const route = path.slice(prefix.length);
		if (route === "/warm") {
			await duckdb("SELECT 1", []);
			return new Response(null, { status: 204 });
		}
		if (!["/dataset-preview", "/request-v5", "/request-v6", "/request-evaluation", "/result", "/status", "/cancel"].includes(route)) return undefined;
		const input = await body();
		if (!input || typeof input !== "object") return invalid();
		if (route === "/status") {
			if (!Array.isArray(input.jobIds) || input.jobIds.some((id: unknown) => typeof id !== "string")) return invalid();
			const entries = await Promise.all(input.jobIds.map(async (id: string) => {
				const job = await ownedJob(id);
				return job ? [[id, job.result]] : [];
			}));
			return json(Object.fromEntries(entries.flat()));
		}
		if (route === "/result" || route === "/cancel") {
			if (typeof input.jobId !== "string") return invalid();
			const job = await ownedJob(input.jobId);
			if (!job) return json({ errorName: "Preview:JobNotFound" }, 404);
			if (route === "/result") return json({ result: job.result });
			job.result = { type: "error", error: { type: "cancelled", cancelled: {} } };
			await kvSet(namespace, input.jobId, job);
			return new Response(null, { status: 204 });
		}
		const rowLimit = input.rowLimit ?? 1000;
		if (!Number.isInteger(rowLimit) || rowLimit < 1 || rowLimit > 10000) return invalid();
		if (route === "/dataset-preview" && typeof input.datasetRid !== "string") return invalid();
		if (Object.keys(input.postProcessors ?? {}).length || Object.keys(input.postProcessorsV2 ?? {}).length || input.postProcessor)
			return json({ errorName: "Preview:UnsupportedPostProcessor" }, 400);
		try {
			const previewInput = route === "/request-evaluation" ? evaluationInput(input) : input;
			const plan = await planFor(previewInput);
			const result = await execute({ kind: "limit", limit: rowLimit, input: plan }, { branchId: branchOf(previewInput.branch), maxRows: rowLimit });
			const jobId = crypto.randomUUID();
			const preview = success(tableResult(result));
			await kvSet(namespace, jobId, { owner: currentUser().id, result: preview, createdAt: new Date().toISOString() });
			return json({ result: success({ jobId, result: preview }) });
		} catch (error) {
			return json({ errorName: "Preview:ExecutionFailed", parameters: { message: String(error) } }, 400);
		}
	},
};
export default svc;

import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";
import { checkBuildable, putEvaluationJobspec } from "./eddie";

const record = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const prefix = "/builder/evals";
const handle: Service["handle"] = async ({ method, path, body }) => {
	if (method !== "POST") return undefined;
	const action = path.slice(path.indexOf(prefix) + prefix.length);
	if (action !== "/check-evaluable" && action !== "/put-evaluation-jobspec") return undefined;
	const input = await body();
	if (!record(input)) return invalidArgument();
	if (action === "/put-evaluation-jobspec") {
		const { pipelineRid, evaluationId, jobspec } = input;
		if (typeof pipelineRid !== "string" || !pipelineRid || typeof evaluationId !== "string" || !evaluationId || !record(jobspec)) return invalidArgument();
		const stored = await putEvaluationJobspec(pipelineRid, evaluationId, jobspec);
		return stored ? json(stored) : resourceNotFound();
	}
	const requests = input.requests ?? (input.pipeline ? [input] : []);
	if (!Array.isArray(requests) || !requests.every(record)) return invalidArgument();
	return json({ results: requests.map(request => {
		const evaluationId = request.evaluationId;
		const pipeline = request.pipeline ?? input.pipeline;
		if (!record(pipeline) || !Array.isArray(pipeline.transforms) || !pipeline.transforms.every(record) || (pipeline.targets !== undefined && (!Array.isArray(pipeline.targets) || !pipeline.targets.every(record)))) {
			return { evaluationId, result: { type: "configErrors", configErrors: { configErrors: [{type: "generic", generic: {message: "A pipeline graph is required"}}], evaluatorErrors: {} } } };
		}
		const checked = checkBuildable({ ...input, ...request, pipeline } as Parameters<typeof checkBuildable>[0]);
		const rawEvaluators = request.evaluators ?? {};
		const entries = Array.isArray(rawEvaluators) ? rawEvaluators.map((item, index) => [String(item?.id ?? index), item]) : record(rawEvaluators) ? Object.entries(rawEvaluators) : [];
		const transforms = new Set(pipeline.transforms.map(transform => String(transform.id)));
		const evaluatorErrors: Record<string, unknown> = {};
		const evaluators = Object.fromEntries(entries.flatMap(([id, evaluator]) => {
			if (!record(evaluator) || typeof evaluator.transformId !== "string" || !transforms.has(evaluator.transformId)) {
				evaluatorErrors[id] = {type: "generic", generic: {message: "Evaluator transform does not exist"}};
				return [];
			}
			return [[id, evaluator]];
		}));
		const result = Object.keys(evaluatorErrors).length
			? {type: "evaluatorErrors", evaluatorErrors: {transforms: checked.result.type === "success" ? checked.result.success?.transforms : checked.result.error?.transforms, evaluatorErrors}}
			: checked.result.type === "success"
			? { type: "success", success: { ...checked.result.success, evaluators } }
			: { type: "transformErrors", transformErrors: { ...checked.result.error, evaluators } };
		return { evaluationId, result };
	}) });
};

export default { name: "ai-fde-pipeline-builder-evals", prefix: `/ai-fde/api${prefix}`, handle } satisfies Service;
export const eddieBuilderEvals = { name: "eddie-pipeline-builder-evals", prefix: `/eddie/api${prefix}`, handle } satisfies Service;

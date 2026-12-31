import { isRecord } from "../lib/ai-fde-store";
import { catalog, loadProviders } from "../lib/llm-providers";
import { json, type Service } from "../router";
import { checkPipeline, type PipelineCheckRequest } from "./_pipeline-validation";

const prefix = "/ai-fde/api/agent/checks";
const generic = (message: string) => ({ type: "generic", generic: { message } });

export default {
	name: "agent-checks",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (method !== "PUT" || !["/check", "/check-publishable"].includes(rest)) return;
		const request = await body();
		const definition = request?.agentFunction?.definition;
		if (!isRecord(definition) || !Array.isArray(definition.transforms))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message: "agentFunction.definition.transforms must be an array" } }, 400);
		await loadProviders();
		const errors: ReturnType<typeof generic>[] = [];
		const transforms = definition.transforms;
		const ids = new Set<string>();
		for (const transform of transforms) {
			if (!isRecord(transform) || typeof transform.id !== "string" || ids.has(transform.id)) {
				errors.push(generic("Each transform must have a unique string id"));
				continue;
			}
			ids.add(transform.id);
			if (transform.transformId !== "createAgent") continue;
			const args = isRecord(transform.arguments) ? transform.arguments : {};
			const model = isRecord(args.model) ? args.model : {};
			const primitive = isRecord(model.primitive) ? model.primitive : {};
			const selected = isRecord(primitive.model) ? primitive.model : {};
			if (!catalog().some((entry) => entry.apiName === selected.modelId || entry.rid === selected.modelId))
				errors.push(generic(`Agent model ${selected.modelId ?? "missing"} is not registered`));
		}
		if (rest === "/check-publishable" && transforms.filter((transform) => transform?.transformId === "createAgent").length !== 1)
			errors.push(generic("Publishing requires exactly one createAgent transform"));
		const pipeline = {
			...definition,
			transforms: transforms.filter(isRecord),
			groups: [...(Array.isArray(definition.groups) ? definition.groups : []), { definition: { id: "createAgent" } }],
		} as PipelineCheckRequest["pipeline"];
		const checked = checkPipeline({ pipeline }).result;
		const result = errors.length ? {
			type: "error",
			error: {
				...(checked.type === "error" ? checked.error : { transforms: {}, targets: {}, samplingStrategyErrors: {}, globalWarnings: [] }),
				argumentErrors: errors,
			},
		} : checked;
		if (rest === "/check") return json({ result });
		return json({ result: result.type === "success"
			? { type: "publishable", publishable: {} }
			: { type: "notPublishable", notPublishable: { checkResult: result, argumentErrors: errors, ontologyBindingErrors: [], outputErrors: [], configErrors: [] } } });
	},
} satisfies Service;

import { answerText } from "../lib/llm-completion";
import { findModel } from "../lib/llm-providers";
import { json, type Service } from "../router";

const service = (prefix: string): Service => ({
	name: "ontology-llm",
	prefix,
	handle: async ({ path, method, body }) => {
		if (path !== `${prefix}/usePlugin` || method !== "POST") return;
		const input = await body();
		const plugin = input?.stringPlugin;
		if (input?.type !== "stringPlugin" || typeof plugin?.userPrompt !== "string" || typeof plugin?.config?.languageModelApiName !== "string")
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const model = findModel(plugin.config.languageModelApiName);
		if (!model)
			return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { languageModelApiName: plugin.config.languageModelApiName } }, 404);
		const answer = await answerText(model, plugin.userPrompt);
		return json({ type: "stringPlugin", stringPlugin: { response: answer } });
	},
});

export default service("/ai-fde/api/llm");
export const metadataLlm = service("/ontology-metadata/api/llm");

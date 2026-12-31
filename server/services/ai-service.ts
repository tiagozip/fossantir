import { authorize } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { createCompletion } from "../lib/llm-completion";
import { catalog, findModel, findModelByRid, loadProviders } from "../lib/llm-providers";
import { objectTypeDefs } from "../lib/store";
import { json, type Service } from "../router";

type Data = Record<string, unknown>;
const prefix = "/ai-fde/api/ai/v1";
const asRecord = (value: unknown): Data => value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
const messageText = (value: unknown): string => {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) return value.map(messageText).filter(Boolean).join(" ");
	const record = asRecord(value);
	return messageText(record.text ?? record.content ?? "");
};

const svc: Service = {
	name: "ai-service",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (rest === "/object-suggestions" && method === "POST") {
			const input = asRecord(await body());
			const query = String(input.query ?? input.searchTerm ?? input.prefix ?? input.text ?? "").trim().toLowerCase();
			const limit = Number(input.limit ?? 20);
			if (!Number.isInteger(limit) || limit < 1 || limit > 1000) return invalidArgument("Default:InvalidArgument", { message: "limit must be between 1 and 1000" });
			const named = objectTypeDefs.filter((type) => !query || `${type.displayName ?? ""} ${type.id} ${type.pluralDisplayName ?? ""}`.toLowerCase().includes(query));
			const matches = [];
			for (const type of named) if ((await authorize(type.rid)).allowed) matches.push(type);
			return json({ suggestions: matches.slice(0, limit).map((type) => ({ objectTypeRid: type.rid, objectTypeId: type.id, displayName: type.displayName ?? type.id, titleProperty: type.titleProperty })), total: matches.length });
		}
		if ((rest !== "/completion" || method !== "PUT") && (rest !== "/chat/v2" || method !== "PUT")) return undefined;
		const input = asRecord(await body());
		const request = asRecord(input.request ?? input);
		const params = asRecord(request.params);
		const messages = Array.isArray(request.messages) ? request.messages.map((entry) => {
			const message = asRecord(entry);
			return { role: String(message.role ?? "USER").toUpperCase(), content: messageText(message.content) };
		}) : [];
		const prompt = messageText(request.prompt ?? request.text ?? "");
		if (rest === "/chat/v2" ? !messages.length : !prompt.trim()) return invalidArgument("Default:InvalidArgument", { message: rest === "/chat/v2" ? "messages are required" : "prompt is required" });
		if (Array.isArray(request.functions) && request.functions.length) return invalidArgument("Default:InvalidArgument", { message: "function calling is not supported by this legacy completion adapter" });
		await loadProviders();
		const rid = String(request.languageModelRid ?? input.languageModelRid ?? "");
		const model = rid ? findModelByRid(rid) ?? findModel(rid) : catalog()[0];
		if (!model) return resourceNotFound("LanguageModelService:LanguageModelNotFound", { languageModelRid: rid });
		const options = { maxTokens: params.maxTokens ?? request.maxTokens ?? 1024, temperature: params.temperature ?? request.temperature };
		if (rest === "/completion") return json(await createCompletion(model, { generic: { ...options, prompt } }));
		const response = await createCompletion(model, { genericChat: { ...options, messages } });
		const completion = asRecord(response.genericChat).completion;
		return json({ choices: [{ message: { role: "ASSISTANT", content: completion } }], model: model.apiName });
	},
};

export default svc;

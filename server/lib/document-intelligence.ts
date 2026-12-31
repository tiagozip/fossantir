import { kvSet } from "../db";
import { completionChunks } from "./llm-completion";
import { findModel, findModelByRid } from "./llm-providers";

type Chat = {
	modelLocator: { apiName?: string; registeredModelRid?: string };
	systemPrompt?: string;
	userPrompt?: string;
};

export const extractDocumentFields = async (
	chat: Chat,
	pages: { page: number; text: string }[],
	identity: { mediaSetRid: string; mediaItemRid: string; contentHash: string },
) => {
	const locator = chat.modelLocator;
	const model = locator?.registeredModelRid
		? findModelByRid(locator.registeredModelRid)
		: findModel(locator?.apiName ?? "");
	if (!model || model.provider.type === "echo") throw new Error("Document extraction requires a configured language model");
	const tokenUsage = { promptTokens: 0, completionTokens: 0, maxTokens: 4096 };
	const textPages: { page: number; text: string; vlmEnhancedText: string }[] = [];
	for (const page of pages) {
		const prompt = `${chat.userPrompt ?? "Extract the document fields."}\n\nDocument page ${page.page + 1}:\n${page.text}`;
		const request = model.provider.type === "anthropic"
			? { claudeChat: { maxTokens: 4096, system: chat.systemPrompt ?? "Extract only information present in the document.", messages: [{ role: "USER", content: [{ type: "text", text: { text: prompt } }] }] } }
			: { gptChat: { messages: [{ role: "SYSTEM", content: chat.systemPrompt ?? "Extract only information present in the document." }, { role: "USER", content: prompt }] } };
		let text = "";
		for await (const chunk of completionChunks(model, request)) {
			if (chunk.type === "contentBlockDelta") text += (chunk.contentBlockDelta as { textDelta?: { text: string } }).textDelta?.text ?? "";
			if (chunk.type === "tokenUsage") {
				const usage = chunk.tokenUsage as { inputTokens?: number; outputTokens?: number; promptTokens?: number; completionTokens?: number };
				tokenUsage.promptTokens += usage.inputTokens ?? usage.promptTokens ?? 0;
				tokenUsage.completionTokens += usage.outputTokens ?? usage.completionTokens ?? 0;
			}
			if (chunk.type === "chunkChoices") {
				const choices = chunk.chunkChoices as { choices?: { message?: { content?: string } }[] };
				text += choices.choices?.[0]?.message?.content ?? "";
			}
			if (chunk.type === "completionUsage") {
				const { usage } = chunk.completionUsage as { usage: { prompt_tokens?: number; completion_tokens?: number } };
				tokenUsage.promptTokens += usage.prompt_tokens ?? 0;
				tokenUsage.completionTokens += usage.completion_tokens ?? 0;
			}
		}
		if (!text.trim()) throw new Error("Document extraction returned no content");
		textPages.push({ page: page.page, text: page.text, vlmEnhancedText: text });
	}
	const result = { pages: { type: "textPages", textPages }, metrics: { tokenUsage } };
	await kvSet("mio-document-intelligence", `${identity.mediaSetRid}/${identity.mediaItemRid}/${identity.contentHash}/${crypto.randomUUID()}`, { ...identity, modelRid: model.rid, result, completedAt: new Date().toISOString() });
	return result;
};

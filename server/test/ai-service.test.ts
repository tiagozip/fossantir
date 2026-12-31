import { afterAll, beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { catalog, keyHintOf, removeProvider, saveProvider } from "../lib/llm-providers";
import { objectTypeDefs } from "../lib/store";
import ai from "../services/ai-service";
import { type FakeProvider, startFakeProvider } from "./llm-fake-provider";

const providerId = `ai-service-${crypto.randomUUID()}`;
let fake: FakeProvider;
let modelRid: string;
const call = async (method: string, path: string, value: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await ai.handle({ url, path, method, req: new Request(url, { method }), body: async () => value });
	if (!response) throw new Error(`Unhandled ${path}`);
	return { status: response.status, data: (await response.json()) as any };
};

beforeAll(async () => {
	await migrate();
	fake = startFakeProvider();
	const stamp = new Date().toISOString();
	await saveProvider({ id: providerId, name: providerId, type: "anthropic", baseUrl: fake.url, apiKey: "test-key", keyHint: keyHintOf("test-key"), models: ["fake-claude"], createdAt: stamp, updatedAt: stamp });
	modelRid = catalog().find((model) => model.provider.id === providerId)?.rid ?? "";
});

afterAll(async () => {
	await removeProvider(providerId);
	fake.stop();
});

test("chat and completion execute the selected model and reject invalid inputs", async () => {
	const { status: chatStatus, data: chat } = await call("PUT", "/ai-fde/api/ai/v1/chat/v2", { request: { languageModelRid: modelRid, messages: [{ role: "SYSTEM", content: "concise" }, { role: "USER", content: "inventory" }] } });
	expect(chatStatus).toBe(200);
	expect(chat.choices[0].message.content).toBe("Fake claude says: inventory");
	const { status: completionStatus, data: completion } = await call("PUT", "/ai-fde/api/ai/v1/completion", { request: { languageModelRid: modelRid, prompt: "revenue" } });
	expect(completionStatus).toBe(200);
	expect(completion.generic.completion).toBe("Fake claude says: revenue");
	const { data: second } = await call("PUT", "/ai-fde/api/ai/v1/chat/v2", { request: { languageModelRid: modelRid, messages: [{ role: "USER", content: "different question" }] } });
	expect(second.choices[0].message.content).not.toBe(chat.choices[0].message.content);
	expect(fake.seen.at(-1)?.path).toBe("/v1/messages");
	expect(fake.seen.map((request) => request.body.messages.at(-1)?.content[0]?.text).slice(-3)).toEqual(["inventory", "revenue", "different question"]);
	expect(fake.seen.at(-3)?.body.system).toBe("concise");
	expect((await call("PUT", "/ai-fde/api/ai/v1/chat/v2", { request: { languageModelRid: modelRid, messages: [] } })).status).toBe(400);
	expect((await call("PUT", "/ai-fde/api/ai/v1/chat/v2", { request: { languageModelRid: "ri.language-model-service.main.model.missing", messages: [{ role: "USER", content: "hi" }] } })).status).toBe(404);
});

test("object suggestions search the shared ontology registry", async () => {
	const type = { id: `aircraft-${crypto.randomUUID()}`, rid: `ri.ontology.main.object-type.${crypto.randomUUID()}`, datasetRid: "ri.foundry.main.dataset.test", primaryKey: "id", titleProperty: "name", displayName: "Aircraft", pluralDisplayName: "Aircraft", properties: [] };
	objectTypeDefs.push(type);
	try {
		const { status, data: found } = await call("POST", "/ai-fde/api/ai/v1/object-suggestions", { query: type.id });
		expect(status).toBe(200);
		expect(found.suggestions).toEqual([{ objectTypeRid: type.rid, objectTypeId: type.id, displayName: "Aircraft", titleProperty: "name" }]);
		expect((await call("POST", "/ai-fde/api/ai/v1/object-suggestions", { query: "no-such-type-8c1bf" })).data.suggestions).toEqual([]);
		expect((await call("POST", "/ai-fde/api/ai/v1/object-suggestions", { query: type.id, limit: 0 })).status).toBe(400);
	} finally {
		objectTypeDefs.splice(objectTypeDefs.indexOf(type), 1);
	}
});

import { afterAll, beforeAll, expect, test } from "bun:test";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import gateway from "../services/graphql-gateway";

const named = async (name: string, variables: Record<string, unknown> = {}) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ requests: [{ name, variables }] }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}").data;
};

const now = "2026-01-01T00:00:00.000Z";

beforeAll(async () => {
	await saveProvider({
		id: "gateway-test",
		name: "Gateway test",
		type: "openai-compatible",
		baseUrl: "http://127.0.0.1:9/v1",
		apiKey: null,
		keyHint: null,
		models: ["model-a", "model-b"],
		createdAt: now,
		updatedAt: now,
	});
});

afterAll(() => removeProvider("gateway-test"));

test("UseModelQuery lists configured models with a chat completion input spec", async () => {
	const data = await named("UseModelQuery", { attribution: { user: {} } });
	const versions = data.languageModels.map(
		(m: { function: { latestVersion: Record<string, unknown> } }) =>
			m.function.latestVersion,
	);
	expect(versions.length).toBe(2);
	const locator = versions[0].locatorV2 as {
		__typename: string;
		languageModel: { name: string; rid: string; inputSpec: unknown };
	};
	expect(locator.__typename).toBe("FunctionLocator_LanguageModel");
	expect(locator.languageModel.name).toBe("model-a");
	expect(locator.languageModel.rid).toStartWith(
		"ri.language-model-service..language-model.gateway-test-",
	);
	expect(locator.languageModel.inputSpec).toEqual({
		__typename: "LanguageModelInputSpec_Completion",
		inputTypes: [
			"GPT_CHAT_COMPLETION",
			"GENERIC_CHAT_COMPLETION",
			"GENERIC_COMPLETION",
			"GENERIC_VISION_COMPLETION",
		],
	});
	expect((versions[0].function as { rid: string }).rid).toStartWith(
		"ri.function-registry",
	);
});

test("language model catalogs list models and page v4", async () => {
	const v2 = await named("LanguageModelsQuery");
	const first = await named("LanguageModelsV4Query", {
		attribution: { user: {} },
		pageSize: 1,
		modelOrigins: ["PALANTIR_PROVIDED"],
	});
	expect(first.languageModelsV4.values.length).toBe(1);
	expect(first.languageModelsV4.nextPageToken).toBe("1");
	const second = await named("LanguageModelsV4Query", {
		attribution: { user: {} },
		pageSize: 1,
		pageToken: "1",
		modelOrigins: ["PALANTIR_PROVIDED"],
	});
	expect(second.languageModelsV4.values.length).toBe(1);
	expect(second.languageModelsV4.nextPageToken).not.toBe("1");
	expect(first.languageModelsV4.values[0].rid).not.toBe(
		second.languageModelsV4.values[0].rid,
	);
	expect(v2.languageModels.length).toBeGreaterThan(0);
	const registered = await named("LanguageModelsV4Query", {
		attribution: { user: {} },
		pageSize: 10,
		modelOrigins: ["REGISTERED"],
	});
	expect(registered.languageModelsV4.values.map((model: { displayName: string }) => model.displayName)).toEqual(["model-a", "model-b"]);
});

test("languageModel resolves one model by rid and null for unknown rids", async () => {
	const { languageModels } = await named("LanguageModelsQuery");
	const rid = languageModels[1].rid;
	const found = await named("LanguageModelNameQuery", { rid });
	expect(found.languageModel.name).toBe("model-b");
	const window = await named("LanguageModelContextWindowQuery", {
		languageModelRid: rid,
	});
	expect(window.languageModel.contextWindow).toBe(200000);
	const missing = await named("LanguageModelNameQuery", {
		rid: "ri.language-model-service..language-model.nope",
	});
	expect(missing.languageModel).toBeNull();
});

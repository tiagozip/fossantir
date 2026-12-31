import { afterAll, beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { createCompletion } from "../lib/llm-completion";
import {
	envProviders,
	findModel,
	loadProviders,
	removeProvider,
	saveProvider,
} from "../lib/llm-providers";
import gateway from "../services/graphql-gateway";

const providerId = "pilot-echo";

const bulk = async (requests: unknown[]) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ requests }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}");
};

beforeAll(async () => {
	await migrate();
	await saveProvider({
		id: providerId,
		name: "Pilot echo",
		type: "echo",
		baseUrl: "echo://local",
		apiKey: null,
		keyHint: null,
		models: ["claude-sonnet-4-6", "claude-haiku-4-5"],
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	});
});

afterAll(() => removeProvider(providerId));

test("GetAllUsableLanguageModelsQuery lists the api names Pilot allowlists for a stored provider", async () => {
	await loadProviders();
	const { data } = await bulk([
		{
			hash: "c63b055da657f3c19870d59ccba415c8989a6f33a1feec5bf94fdedf089310ca",
			name: "GetAllUsableLanguageModelsQuery",
			variables: {},
		},
	]);
	const names = data.languageModels.map((m: { apiName: string }) => m.apiName);
	expect(names).toContain("AnthropicClaude_4_6_Sonnet");
	expect(names).toContain("AnthropicClaude_4_5_Haiku");
	const large = [
		"GPT_5_6_SOL",
		"AnthropicClaude_4_6_Opus",
		"AnthropicClaude_4_6_Sonnet",
	].find((name) => names.includes(name));
	expect(large).toBe("AnthropicClaude_4_6_Sonnet");
});

test("AvailableModelsQuery gives every registered model an origin rid", async () => {
	const { data } = await bulk([
		{
			hash: "8c1954f14aecff2d80c81d3f0285ce565098d84b8482a675c83c2d725c7873db",
			name: "AvailableModelsQuery",
			variables: {
				attribution: { user: {} },
				pageSize: 100,
				registeredModelInputTypes: ["CLAUDE_CHAT", "GPT_CHAT_COMPLETION"],
			},
		},
	]);
	const registered = data.registeredModels.values as {
		displayName: string;
		originInfo: { rid: string };
	}[];
	const mine = registered.filter((m) => m.displayName.startsWith("claude-"));
	expect(mine.map((m) => m.displayName).sort()).toEqual([
		"claude-haiku-4-5",
		"claude-sonnet-4-6",
	]);
	for (const m of mine)
		expect(m.originInfo.rid).toStartWith(
			"ri.language-model-service..language-model.pilot-echo-",
		);
	expect(
		data.palantirProvidedModels.values.some(
			(m: { originInfo: { apiName?: string } }) =>
				m.originInfo.apiName === "AnthropicClaude_4_6_Sonnet",
		),
	).toBe(true);
	expect(
		data.palantirProvidedModels.values.map(
			(m: { originInfo: { apiName: string } }) => m.originInfo.apiName,
		).sort(),
	).toEqual(["AnthropicClaude_4_5_Haiku", "AnthropicClaude_4_6_Sonnet"]);
	const provider = findModel("AnthropicClaude_4_6_Sonnet")?.provider;
	if (!provider) throw new Error("provider missing");
	await removeProvider(providerId);
	const empty = await bulk([
		{ name: "AvailableModelsQuery", variables: { pageSize: 100 } },
	]);
	expect(empty.data.palantirProvidedModels.values).toEqual([]);
	expect(empty.data.registeredModels.values).toEqual([]);
	await saveProvider(provider);
});

test("Pilot catalogs follow persisted model changes and route the preferred GPT alias", async () => {
	const provider = findModel("AnthropicClaude_4_6_Sonnet")?.provider;
	if (!provider) throw new Error("provider missing");
	try {
		await saveProvider({ ...provider, models: ["gpt-5-6-sol"] });
		await loadProviders();
		const { data } = await bulk([
			{ name: "GetAllUsableLanguageModelsQuery", variables: {} },
		]);
		const names = data.languageModels.map((m: { apiName: string }) => m.apiName);
		expect(names).toContain("GPT_5_6_SOL");
		expect(names).not.toContain("AnthropicClaude_4_6_Sonnet");
		const available = await bulk([
			{ name: "AvailableModelsQuery", variables: { pageSize: 100 } },
		]);
		expect(
			available.data.palantirProvidedModels.values.map(
				(m: { originInfo: { apiName: string } }) => m.originInfo.apiName,
			),
		).toEqual(["GPT_5_6_SOL"]);
		const model = findModel("GPT_5_6_SOL");
		expect(model?.modelId).toBe("gpt-5-6-sol");
		if (!model) throw new Error("GPT alias missing");
		const reply = await createCompletion(model, {
			gptChat: { messages: [{ role: "USER", content: "catalog mutation" }] },
		});
		expect(reply.gptChat.choices[0].message.content).toBe("echo: catalog mutation");
	} finally {
		await saveProvider(provider);
	}
});

test("Pilot aliases advertise the configured model and send its real id to the provider", async () => {
	const modelId = "local/SmolLM2-Instruct";
	const alias = "GPT_5_6_SOL";
	let upstreamModel: unknown;
	using upstream = Bun.serve({
		port: 0,
		async fetch(request) {
			upstreamModel = (await request.json()).model;
			return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "provider reply" } }] })}\n\ndata: [DONE]\n\n`);
		},
	});
	const env = {
		FOSSANTIR_LLM_BASE_URL: upstream.url.href,
		FOSSANTIR_LLM_MODELS: modelId,
		FOSSANTIR_LLM_ALIASES: `${alias}=${modelId},GPT_5_mini=unconfigured`,
	};
	const [provider] = envProviders(env);
	const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
	Object.assign(process.env, env);
	try {
		await loadProviders();
		const model = findModel(alias);
		expect(model?.provider.id).toBe(provider.id);
		expect(model?.modelId).toBe(modelId);
		expect(findModel("GPT_5_mini")).toBeUndefined();
		const usable = await bulk([{ name: "GetAllUsableLanguageModelsQuery", variables: {} }]);
		expect(usable.data.languageModels).toContainEqual(expect.objectContaining({ apiName: alias }));
		const available = await bulk([{ name: "AvailableModelsQuery", variables: { pageSize: 100 } }]);
		expect(available.data.palantirProvidedModels.values).toContainEqual(expect.objectContaining({
			displayName: modelId,
			originInfo: expect.objectContaining({ apiName: alias }),
		}));
		if (!model) throw new Error("configured alias missing");
		const reply = await createCompletion(model, {
			gptChat: { messages: [{ role: "USER", content: "test the configured model" }] },
		});
		expect(upstreamModel).toBe(modelId);
		expect(reply.gptChat.choices[0].message.content).toBe("provider reply");
	} finally {
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		await loadProviders();
	}
});

test("FOSSANTIR_LLM_ECHO_MODELS names the offline echo models", () => {
	const [echo] = envProviders({
		FOSSANTIR_LLM_ECHO: "1",
		FOSSANTIR_LLM_ECHO_MODELS: "claude-sonnet-4-6, gpt-5-mini",
	});
	expect(echo.type).toBe("echo");
	expect(echo.models).toEqual(["claude-sonnet-4-6", "gpt-5-mini"]);
	expect(envProviders({ FOSSANTIR_LLM_ECHO: "1" })[0].models).toEqual(["echo"]);
});

test("a completion sent to the allowlisted name reaches the stored provider", async () => {
	const model = findModel("AnthropicClaude_4_6_Sonnet");
	expect(model?.provider.id).toBe(providerId);
	if (!model) throw new Error("alias missing");
	const reply = await createCompletion(model, {
		gptChat: { messages: [{ role: "USER", content: "build a todo app" }] },
	});
	expect(reply.gptChat.choices[0].message.content).toBe(
		"echo: build a todo app",
	);
});

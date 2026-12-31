import { afterAll, beforeAll, expect, test } from "bun:test";
import { catalog, removeProvider, saveProvider } from "../lib/llm-providers";
import gateway from "../services/graphql-gateway";

const named = async (name: string, variables: Record<string, unknown>) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ requests: [{ name, variables }] }),
	});
	expect(response?.status).toBe(200);
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	const result = JSON.parse(event ?? "{}");
	expect(result.errors).toBeUndefined();
	return result.data;
};

const providerId = "catalog-registered-test";
const now = "2026-01-01T00:00:00.000Z";

beforeAll(async () => {
	await saveProvider({
		id: providerId,
		name: "Catalog registered test",
		type: "echo",
		baseUrl: "echo://local",
		apiKey: null,
		keyHint: null,
		models: ["catalog-local-a", "catalog-local-b"],
		createdAt: now,
		updatedAt: now,
	});
});

afterAll(() => removeProvider(providerId));

test("registered models query pages the persisted provider catalog", async () => {
	const first = await named("RegisteredModelsQuery", {
		modelOrigins: ["REGISTERED"],
		pageSize: 1,
	});
	const models = catalog().filter((model) => model.provider.id === providerId);
	expect(first.languageModelsV3.values).toEqual([
		expect.objectContaining({ rid: models[0].rid, displayName: "catalog-local-a" }),
	]);
	expect(first.languageModelsV3.nextPageToken).toBe("1");
	const second = await named("RegisteredModelsQuery", {
		modelOrigins: ["REGISTERED"],
		pageSize: 1,
		pageToken: first.languageModelsV3.nextPageToken,
	});
	expect(second.languageModelsV3.values[0].rid).toBe(models[1].rid);
	expect(second.languageModelsV3.nextPageToken).toBeNull();
	const all = await named("RegisteredModelsQuery", { pageSize: 200 });
	expect(all.languageModelsV3.values).toHaveLength(96);
});

test("provided and registered v4 model origins stay separate", async () => {
	const provided = await named("ModelCatalogViewableModelsQuery", {
		attribution: { user: {} },
		pageSize: 200,
	});
	expect(provided.languageModelsV4.values).toHaveLength(94);
	expect(provided.languageModelsV4.values.every((model: { originInfo: { __typename: string } }) =>
		model.originInfo.__typename === "PalantirProvidedLanguageModelV4Info",
	)).toBe(true);
	const registered = await named("LanguageModelsV4Query", {
		attribution: { user: {} },
		modelOrigins: ["REGISTERED"],
		pageSize: 10,
	});
	expect(registered.languageModelsV4.values.map((model: { displayName: string }) => model.displayName))
		.toEqual(["catalog-local-a", "catalog-local-b"]);
	await removeProvider(providerId);
	const empty = await named("RegisteredModelsQuery", {
		modelOrigins: ["REGISTERED"],
		pageSize: 10,
	});
	expect(empty.languageModelsV3.values).toEqual([]);
});

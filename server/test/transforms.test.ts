import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices, type Service } from "../router";
import { saveProvider, removeProvider } from "../lib/llm-providers";
import external from "../services/external-transforms";
import registry, { registerSourceFunction } from "../services/function-registry";
import { saveSparkProfile } from "../services/spark-configuration-service";
import transforms from "../services/transforms";

beforeAll(loadServices);

const call = async (service: Service, method: string, suffix: string, input?: unknown) => {
	const path = `${service.prefix}${suffix}`;
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await dispatch(req, url, path);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, data: text ? JSON.parse(text) : undefined };
};

const op = async (method: string, path: `/transformations/${string}`, input?: unknown) => {
	const response = await call(transforms, method, path.slice("/transformations".length), input);
	if (response.status < 400) expect(response.status).toBe(200);
	return response;
};

test("transform discovery follows installed function versions, pipeline grants and logical types", async () => {
	const fn = registerSourceFunction({ displayName: `Registry ${crypto.randomUUID()}`, source: "export function run() { return 7; }" });
	if (!("functionRid" in fn)) throw new Error("function registration failed");
	const ref = { transformId: fn.functionRid, version: { major: 1 } };
	const pipelineRid = `ri.eddie.main.pipeline.${crypto.randomUUID()}`;
	const scope = { type: "pipeline", pipeline: { pipelineRid } };
	const logicalType = { id: "currency", version: { major: 1 }, displayName: "Currency" };
	expect((await call(registry, "POST", `/functions/${fn.functionRid}/specs`, { version: "1.0.0", inputs: [], logicalTypes: [logicalType] })).status).toBe(200);
	expect((await op("POST", "/transformations/available-installed-transforms", { scope })).data.transforms).toEqual([]);
	expect((await call(external, "POST", "/install", { transform: ref })).status).toBe(204);
	expect((await call(external, "POST", "/grant-to-pipeline", { transform: ref, pipelineRid })).status).toBe(204);
	expect((await op("POST", "/transformations/available-installed-transforms", { scope })).data.transforms).toEqual([ref]);
	expect((await op("POST", "/transformations/installed-transforms", { scope, transforms: [ref] })).data.definitions[0].id).toBe(fn.functionRid);
	expect((await op("POST", "/transformations/installed-transforms", { scope, transforms: [{ ...ref, version: { major: 9 } }] })).data.definitions).toEqual([]);
	expect((await op("POST", "/transformations/installed-transform-implementations", { scope, transforms: [ref] })).data.implementations[0].implementation.source).toContain("return 7");
	expect((await op("POST", "/transformations/available-logical-types", { scope })).data.logicalTypes).toEqual([{ id: "currency", version: { major: 1 } }]);
	expect((await op("POST", "/transformations/logical-types", { scope, logicalTypes: [{ id: "currency", version: { major: 1 } }] })).data.definitions).toEqual([logicalType]);
	expect((await op("POST", "/transformations/logical-types", { scope, logicalTypes: [] })).data.definitions).toEqual([]);
	const all = (await op("GET", "/transformations/all")).data;
	expect(all.allTransformDefinitions.some((d: { id: string }) => d.id === fn.functionRid)).toBe(true);
	expect(all.backendInformation.Spark.supportsExternalTransforms).toBe(true);
	expect(all.backendInformation.Spark.supportedTransforms).toContainEqual({ id: fn.functionRid, version: ref.version });
	await call(external, "DELETE", "/delete", { transform: ref });
	expect((await op("POST", "/transformations/available-installed-transforms", { scope })).data.transforms).toEqual([]);
	expect((await op("POST", "/transformations/available-logical-types", { scope })).data.logicalTypes).toEqual([]);
	const afterRemoval = (await op("GET", "/transformations/all")).data;
	expect(afterRemoval.allTransformDefinitions.some((d: { id: string }) => d.id === fn.functionRid)).toBe(false);
	expect(afterRemoval.backendInformation.Spark.supportedTransforms.some((d: { id: string }) => d.id === fn.functionRid)).toBe(false);
});

test("external model lookup, version history and search use the function registry", async () => {
	const name = `Searchable ${crypto.randomUUID()}`;
	const first = registerSourceFunction({ displayName: name, source: "export function run() { return 1; }" });
	if (!("functionRid" in first)) throw new Error("function registration failed");
	registerSourceFunction({ functionRid: first.functionRid, displayName: name, version: "2.0.0", source: "export function run() { return 2; }" });
	const identifier = { modelId: first.functionRid, version: { major: 1 } };
	const loaded = (await op("POST", "/transformations/external-model-definitions", { models: [identifier, { modelId: "missing", version: { major: 1 } }] })).data.loadedModels;
	expect(loaded[0].model.modelResult.model.id).toBe(first.functionRid);
	expect(loaded[1].model.type).toBe("errorDetails");
	const missing = await op("POST", "/transformations/external-model-definitions", { models: [{ ...identifier, version: { major: 9 } }] });
	expect(missing.data.loadedModels[0].model.type).toBe("errorDetails");
	const versions = (await op("POST", "/transformations/external-model-versions", { modelId: first.functionRid })).data.models;
	expect(versions.map((m: { identifier: { version: { major: number } } }) => m.identifier.version.major)).toEqual([2, 1]);
	expect((await op("POST", "/transformations/external-model-versions", { modelId: "missing" })).data.models).toEqual([]);
	expect((await op("PUT", "/transformations/external-model-search", { query: name, pageSize: 1 })).data.loadedModels[0].identifier.modelId).toBe(first.functionRid);
	expect((await op("PUT", "/transformations/external-model-search", { query: "no-match-unique-phrase" })).data.loadedModels).toEqual([]);
	const filter = { type: "andFilter", andFilter: { filters: [{ type: "stringSearch", stringSearch: { searchQuery: name } }] } };
	expect((await op("PUT", "/transformations/external-model-search", { filter })).data.loadedModels.map((m: { identifier: { modelId: string } }) => m.identifier.modelId)).toEqual([first.functionRid]);
	filter.andFilter.filters[0].stringSearch.searchQuery = "not-present";
	expect((await op("PUT", "/transformations/external-model-search", { filter })).data.loadedModels).toEqual([]);
	expect((await op("PUT", "/transformations/external-model-search", { filter: { type: "unsupported" } })).status).toBe(400);
	expect((await op("POST", "/transformations/logical-types", { logicalTypes: [null] })).status).toBe(400);
	expect((await op("POST", "/transformations/installed-transforms", { transforms: [null] })).status).toBe(400);
	expect((await op("PUT", "/transformations/external-model-search", { pageSize: -1 })).status).toBe(400);
	expect((await op("POST", "/transformations/external-model-definitions", { models: [{}] })).status).toBe(400);
});

test("longer transform prefixes override canned generic routes", async () => {
	const path = "/eddie/api/transformations/backends";
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url), url, path);
	expect(response?.status).toBe(200);
	expect(await response?.json()).toEqual({ backends: ["Spark"] });
});

test("backend settings read saved Spark profiles and models read configured providers", async () => {
	const name = `PROFILE_${crypto.randomUUID()}`;
	await saveSparkProfile({ name, rid: `ri.spark-configuration-service.main.profile.${crypto.randomUUID()}`, family: "test", repositoryRids: ["repo-a"] });
	expect((await op("GET", "/transformations/backends")).data.backends).toContain("Spark");
	for (const path of ["/transformations/available-backend-settings", "/transformations/available-backend-settings-v2"] as const) {
		expect((await op("POST", path, { repositoryRid: "repo-a" })).data.computeProfiles.some((p: { id: string }) => p.id === name)).toBe(true);
		expect((await op("POST", path, { repositoryRid: "repo-b" })).data.computeProfiles.some((p: { id: string }) => p.id === name)).toBe(false);
	}
	const providerId = crypto.randomUUID();
	await saveProvider({ id: providerId, name: "Transform models", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["transform-test"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	const models = (await op("GET", "/transformations/all-models")).data.allModelDefinitions;
	const added = models.find((m: { displayName: string }) => m.displayName === "transform-test");
	expect(added?.locator.lms.rid).toBe(`ri.language-model-service..language-model.${added?.id}`);
	expect(added.id.startsWith(`${providerId}-`)).toBe(true);
	expect(models.every((m: { id: string }) => typeof m.id === "string")).toBe(true);
	await removeProvider(providerId);
	expect((await op("GET", "/transformations/all-models")).data.allModelDefinitions.length).toBe(models.length - 1);
});

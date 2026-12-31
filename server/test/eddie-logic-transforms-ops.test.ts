import { expect, test } from "bun:test";
import eddie from "../services/eddie";
import { saveProvider, removeProvider } from "../lib/llm-providers";
import { publishLogicFunction } from "../services/function-registry";

const call = async (path: string, method: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const response = await eddie.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	expect(response?.status).toBe(200);
	return response?.json();
};

test("logic transformation catalogs are derived from registered definitions", async () => {
	const timestamp = new Date().toISOString();
	await saveProvider({ id: "ops064", name: "Local", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["test-model"], createdAt: timestamp, updatedAt: timestamp });
	const get = await call("/logic/transformations/all?language=en", "GET");
	expect(get.allModelDefinitions.some((model: { displayName: string }) => model.displayName === "test-model")).toBe(true);
	const v2 = await call("/logic/transformations/all/v2", "POST", {});
	expect(get.allTransformDefinitions.some((definition: { id: string }) => definition.id === "inlineStringFormat")).toBe(true);
	expect(v2.allTransformDefinitions.map((definition: { id: string }) => definition.id)).toEqual(get.allTransformDefinitions.map((definition: { id: string }) => definition.id));
});

test("built-in model information reflects the configured model catalog", async () => {
	const old = await call("/logic/transformations/builtInModelInformation", "GET");
	const v2 = await call("/logic/transformations/builtInModelInformation/v2", "POST", { attribution: { type: "user" } });
	expect(v2.models).toEqual(old.models);
	expect(v2.models.some((model: { displayName: string }) => model.displayName === "test-model")).toBe(true);
	await removeProvider("ops064");
	const removed = await call("/logic/transformations/builtInModelInformation/v2", "POST", {});
	expect(removed.models.some((model: { displayName: string }) => model.displayName === "test-model")).toBe(false);
});

test("external transform loading resolves definitions and reports misses", async () => {
	const published = publishLogicFunction({ logicRid: "ri.eddie.main.logic.ops064", logicFunctionId: "external", logicVersion: "v1", displayName: "External" });
	if (!("functionRid" in published)) throw new Error(JSON.stringify(published));
	const result = await call("/logic/transformations/external-transforms", "POST", { externalTransformIdentifiers: [{ transformId: published.functionRid }, { transformId: "does-not-exist" }] });
	expect(result.loadedExternalTransforms[0].result.transformResult.transform.displayName).toBe("External");
	expect(result.loadedExternalTransforms[1].result.type).toBe("errorDetails");
	const changed = await call("/logic/transformations/external-transforms", "POST", { externalTransformIdentifiers: [{ transformId: "literalIdentity" }] });
	expect(changed.loadedExternalTransforms[0].result.transformResult.transform.displayName).not.toBe("External");
 const empty = await call("/logic/transformations/external-transforms", "POST", {externalTransformIdentifiers: []});
 expect(empty.loadedExternalTransforms).toEqual([]);
});

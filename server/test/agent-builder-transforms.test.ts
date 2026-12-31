import { expect, test } from "bun:test";
import { saveProvider, removeProvider } from "../lib/llm-providers";
import { publishLogicFunction, deleteFunctionRecord } from "../services/function-registry";
import service from "../services/agent-builder-transforms";
import { operationRequest } from "./operation-request";

test("agent transformation catalog reflects the model registry", async () => {
	const timestamp = new Date().toISOString();
	await saveProvider({ id: "agent-builder-ops001", name: "Local", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["agent-catalog-model"], createdAt: timestamp, updatedAt: timestamp });
	try {
		const withModel = await operationRequest(service, "/ai-fde/api/agent/transformations/all", "PUT", {});
		expect(withModel.allModelDefinitions.some((model: { displayName: string }) => model.displayName === "agent-catalog-model")).toBe(true);
		expect(withModel.allTransformDefinitions.some((definition: { id: string }) => definition.id === "createAgent")).toBe(true);
		await removeProvider("agent-builder-ops001");
		const withoutModel = await operationRequest(service, "/all", "PUT", {});
		expect(withoutModel.allModelDefinitions.some((model: { displayName: string }) => model.displayName === "agent-catalog-model")).toBe(false);
	} finally {
		await removeProvider("agent-builder-ops001");
	}
});

test("external transforms resolve published functions and distinguish missing identifiers", async () => {
	const published = publishLogicFunction({ logicRid: "ri.eddie.main.logic.agent-builder-ops001", logicFunctionId: "external", logicVersion: "v1", displayName: "External agent tool" });
	if (!("functionRid" in published)) throw new Error(JSON.stringify(published));
	try {
		const response = await operationRequest(service, "/ai-fde/api/agent/transformations/external-transforms", "POST", { externalTransformIdentifiers: [{ function: { functionRid: published.functionRid, version: published.functionVersion } }, { transformId: "missing" }] });
		expect(response.loadedExternalTransforms[0].identifier.transformId).toBe(published.functionRid);
		expect(response.loadedExternalTransforms[0].result.transformResult.transform.displayName).toBe("External agent tool");
		expect(response.loadedExternalTransforms[1].result.type).toBe("errorDetails");
		const missing = await operationRequest(service, "/ai-fde/api/agent/transformations/external-transforms", "POST", { externalTransformIdentifiers: [{ transformId: "absent" }] });
		expect(missing.loadedExternalTransforms[0].result.type).toBe("errorDetails");
	} finally {
		deleteFunctionRecord(published.functionRid);
	}
});

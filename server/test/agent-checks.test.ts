import { expect, test } from "bun:test";
import { catalog, saveProvider, removeProvider } from "../lib/llm-providers";
import service from "../services/agent-checks";
import { operationRequest } from "./operation-request";

const valid = { agentFunction: { definition: { transforms: [{ id: "value", transformId: "literalIdentity", arguments: { literal: { type: "literal", literal: "hello" } } }] } } };
const invalid = { agentFunction: { definition: { transforms: [{ id: "value", transformId: "doesNotExist", arguments: {} }] } } };

test("agent checks validate the supplied transform graph", async () => {
	const success = await operationRequest(service, "/ai-fde/api/agent/checks/check", "PUT", valid);
	expect(success.result.type).toBe("success");
	expect(success.result.success.transforms.value).toBeDefined();
	const failed = await operationRequest(service, "/ai-fde/api/agent/checks/check", "PUT", invalid);
	expect(failed.result.type).toBe("error");
	expect(failed.result.error.transforms.value.error.errors[0].type).toBe("transformNotFound");
});

test("publishability requires an agent transform and a known model", async () => {
	const missing = await operationRequest(service, "/ai-fde/api/agent/checks/check-publishable", "PUT", valid);
	expect(missing.result.type).toBe("notPublishable");
	expect(missing.result.notPublishable.argumentErrors[0].generic.message).toContain("exactly one");
	const unknown = { agentFunction: { definition: { transforms: [{ id: "agent", transformId: "createAgent", arguments: { model: { primitive: { model: { modelId: "absent-model" } } } } }] } } };
	const badModel = await operationRequest(service, "/ai-fde/api/agent/checks/check-publishable", "PUT", unknown);
	expect(badModel.result.type).toBe("notPublishable");
	expect(badModel.result.notPublishable.argumentErrors[0].generic.message).toContain("absent-model");
	const timestamp = new Date().toISOString();
	await saveProvider({ id: "agent-checks-ops001", name: "Check model", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["check-model"], createdAt: timestamp, updatedAt: timestamp });
	try {
		unknown.agentFunction.definition.transforms[0].arguments.model.primitive.model.modelId = catalog().find((entry) => entry.provider.id === "agent-checks-ops001")?.apiName ?? "";
		const goodModel = await operationRequest(service, "/ai-fde/api/agent/checks/check-publishable", "PUT", unknown);
		expect(goodModel.result.type).toBe("publishable");
	} finally {
		await removeProvider("agent-checks-ops001");
	}
});

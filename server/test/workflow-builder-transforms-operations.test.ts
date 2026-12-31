import { expect, test } from "bun:test";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import workflowBuilder from "../services/workflow-builder";
import { operationRequest } from "./operation-request";

test("workflow definitions reflect the configured model catalog", async () => {
	const created = await operationRequest(workflowBuilder, "/workflow", "POST", { name: "Catalog test" });
	const input = { workflowRid: created.workflowMetadata.rid, version: { type: "branch", branch: { type: "main" } } };
	const fetchDefinitions = () => operationRequest(workflowBuilder, "/workflow/transformations/all", "POST", input);
	const before = await fetchDefinitions();
	const id = crypto.randomUUID();
	const now = new Date().toISOString();
	await saveProvider({ id, name: "catalog test", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["workflow-test-model"], createdAt: now, updatedAt: now });
	try {
		const after = await fetchDefinitions();
		expect(after.allTransformDefinitions).toEqual(before.allTransformDefinitions);
		expect(after.allModelDefinitions).toHaveLength(before.allModelDefinitions.length + 1);
		expect(after.allModelDefinitions).toContainEqual(expect.objectContaining({ displayName: "workflow-test-model", locator: expect.objectContaining({ type: "lms" }) }));
	} finally {
		await removeProvider(id);
	}
});

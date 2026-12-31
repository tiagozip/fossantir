import { expect, test } from "bun:test";
import "./setup";
import { migrate } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { catalog, removeProvider, saveProvider } from "../lib/llm-providers";
import type { Service } from "../router";
import engine from "../services/agent-engine";
import aiFde from "../services/ai-fde";
import { startFakeProvider } from "./llm-fake-provider";

await migrate();

const request = async (service: Service, method: string, path: string, data: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ path, url, method, req: new Request(url, { method }), body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};
const call = async (service: Service, method: string, path: string, data: unknown = {}) => {
	const response = await request(service, method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};

test("task service reports running and completed engine work scoped to the agent and user", async () => {
	const fake = startFakeProvider(0, { delayMs: 500 });
	const providerId = "task-status-local";
	try {
		await saveProvider({ id: providerId, name: providerId, type: "anthropic", baseUrl: fake.url, apiKey: null, keyHint: null, models: ["fake-claude"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
		const model = catalog().find((entry) => entry.provider.id === providerId);
		expect(model).toBeDefined();
		const agentId = `ri.agent-engine.main.definition.${crypto.randomUUID()}`;
		const { id: sessionId } = await call(engine, "POST", "/agent-engine/api/sessions", { agentLocator: { type: "agentDefinition", agentDefinition: { agentDefinitionRid: agentId } }, arguments: { model: model?.apiName } });
		await call(engine, "POST", `/agent-engine/api/sessions/${sessionId}/event/async`, { id: crypto.randomUUID(), event: { type: "@platform/send-user-message", payload: { parts: [{ type: "text", text: "hello task status" }] } } });
		const runningPath = `/ai-fde/api/task/agent/${agentId}/running-tasks`;
		const running = await call(aiFde, "GET", runningPath);
		expect(running.runningTasks).toHaveLength(1);
		const runId = running.runningTasks[0].runId;
		expect(running.runningTasks[0].sessionId).toBe(sessionId);
		expect(running.runningTasks[0].status.type).toBe("generating");
		const statusPath = `/ai-fde/api/task/${runId}/status`;
		expect((await call(aiFde, "GET", statusPath)).status.type).toBe("generating");
		expect((await call(aiFde, "GET", "/ai-fde/api/task/agent/unrelated/running-tasks")).runningTasks).toEqual([]);
		await userContext.run({ ...fallbackUser, id: "another-owner" }, async () => {
			expect((await call(aiFde, "GET", runningPath)).runningTasks).toEqual([]);
			expect((await request(aiFde, "GET", statusPath)).status).toBe(404);
		});
		const deadline = Date.now() + 8000;
		while ((await call(aiFde, "GET", statusPath)).status.type === "generating" && Date.now() < deadline)
			await Bun.sleep(25);
		const completed = await call(aiFde, "GET", statusPath);
		expect(completed.status.type).toBe("completed");
		expect(completed.sessionId).toBe(sessionId);
		expect((await call(aiFde, "GET", runningPath)).runningTasks).toEqual([]);
		const snapshot = await call(engine, "PUT", `/agent-engine/api/sessions/${sessionId}/snapshot`);
		const reply = snapshot.result.available.snapshot.contextItems[runId];
		expect(reply.data.parts.map((part: { text: string }) => part.text).join("")).toContain("hello task status");
		expect((await request(aiFde, "GET", "/ai-fde/api/task/absent/status")).status).toBe(404);
	} finally {
		await removeProvider(providerId);
		fake.stop();
	}
});

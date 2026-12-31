import { afterAll, beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import { resources } from "../lib/store";
import service from "../services/language-model-service";

await migrate();
const base = "/language-model-service/api";
const enrollment = "ri.multipass..organization.llm-config-test";
const project = "ri.compass.main.resource.llm-config-project";
const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await service.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => payload });
	expect(response?.status).toBe(200);
	return await response?.json();
};

beforeAll(async () => {
	await saveProvider({ id: "configuration-test", name: "Configuration test", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["echo"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	resources.push({ rid: project, name: "LLM project", type: "compass-project", parent: null, organization: enrollment, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
});

afterAll(async () => {
	await removeProvider("configuration-test");
	resources.splice(resources.findIndex((resource) => resource.rid === project), 1);
});

test("LLM enablement resolves persisted enrollment and attribution configuration", async () => {
	expect(await call("GET", "/config/v1/enabled")).toBe(true);
	await call("PUT", `/model-management/enrollment/${enrollment}/config`, { enabled: false });
	expect(await call("GET", `/config/v1/enrollment/${enrollment}/enabled`)).toBe(false);
	await call("PUT", `/model-management/enrollment/${enrollment}/config`, { enabled: true });
	expect(await call("POST", "/config/v1/enabled", { type: "project", project: { projectRid: project } })).toBe(true);
	expect(await call("POST", "/config/v1/enabled", { type: "project", project: { projectRid: "missing" } })).toBe(false);
});

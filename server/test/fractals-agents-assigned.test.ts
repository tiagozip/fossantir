import { expect, test } from "bun:test";
import svc from "../services/fractals-agents";

const call = async (method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await svc.handle({ path, url, method, req: new Request(url, { method }), body: async () => data });
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

test("FractalsAgentService registers and retrieves configuration and redirect", async () => {
	const rid = `ri.fractals.main.agent.${crypto.randomUUID()}`;
	const registered = await call("POST", "/ai-fde/api/agents/register", { agentRid: rid, configuration: { name: "Before", prompts: ["hello"] } });
	expect(registered.status).toBe(200);
	expect(registered.data.agent.configuration.prompts).toEqual(["hello"]);
	const read = await call("PUT", "/ai-fde/api/agents", { agentRid: rid });
	expect(read.data.agent.configuration.name).toBe("Before");
	const redirect = await call("POST", "/ai-fde/api/agents/redirect-link", { agentRid: rid });
	expect(redirect.data.redirectLink).toContain(encodeURIComponent(rid));
	expect((await call("POST", "/ai-fde/api/agents/register", { agentRid: rid, configuration: { name: "After" } })).status).toBe(200);
	expect((await call("PUT", "/ai-fde/api/agents", { agentRid: rid })).data.agent.configuration.name).toBe("After");
	expect((await call("GET", `/ai-fde/api/agents/${rid}`)).data.agent.configuration.name).toBe("After");
});

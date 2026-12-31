import { expect, test } from "bun:test";
import { getCredential, loadCredentials } from "../lib/credentials";
import coordinator from "../services/magritte-coordinator";
import bootvisor from "../services/bootvisor-token";

test("rotates encrypted coordinator tokens for registered agents", async () => {
	const createUrl = new URL("http://localhost/magritte-coordinator/api/agents");
	const agentRes = await coordinator.handle({ path: createUrl.pathname, url: createUrl, method: "POST", req: new Request(createUrl, { method: "POST" }), body: async () => ({ name: "edge-agent" }) });
	const { rid } = await agentRes!.json();
	const call = (agentId: string) => {
		const url = new URL(`http://localhost/magritte-coordinator/api/bootvisor/${encodeURIComponent(agentId)}/token`);
		return bootvisor.handle({ path: url.pathname, url, method: "GET", req: new Request(url), body: async () => ({}) });
	};
	expect((await call("missing"))?.status).toBe(404);
	const first = await (await call(rid))!.json();
	const second = await (await call(rid))!.json();
	expect(first.token.length).toBeGreaterThan(20);
	expect(second.token).not.toBe(first.token);
	await loadCredentials();
	expect(getCredential<{ token: string }>("bootvisor-coordinator-token", rid)?.token).toBe(second.token);
});

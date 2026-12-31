import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`/magritte-coordinator/api${path}`, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
	return (await dispatch(req, url, url.pathname))!;
};

test("heartbeat and ping update only the reporting agent's persisted host", async () => {
	const first = await (await call("POST", "/agent", { name: "host-one" })).json();
	const second = await (await call("POST", "/agent", { name: "host-two" })).json();
	try {
		expect((await call("POST", "/bootvisor/heartbeat", { agentId: first, hostname: "one" })).status).toBe(200);
		expect((await call("POST", "/bootvisor/ping", { agentId: second, hostname: "two" })).status).toBe(200);
		expect((await call("POST", "/bootvisor/ping", { agentId: first, hostname: "changed" })).status).toBe(200);
		const stored = await kvGet<Record<string, { hostname: string; lastHeartbeat: string }>>("magritte-coordinator", "bootvisor-hosts");
		expect(stored?.[first]).toMatchObject({ hostname: "changed", lastHeartbeat: expect.any(String) });
		expect(stored?.[second].hostname).toBe("two");
		expect((await call("POST", "/bootvisor/heartbeat", { agentId: "missing" })).status).toBe(404);
	} finally {
		await call("DELETE", `/agent/${first}`);
		await call("DELETE", `/agent/${second}`);
	}
});

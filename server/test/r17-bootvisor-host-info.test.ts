import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`/magritte-coordinator/api${path}`, "http://localhost");
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
	expect(response?.status).toBe(200);
	return response!.json();
};

test("heartbeat and ping persist the latest host report for each agent", async () => {
	const first = await call("POST", "/agent", { name: "first" });
	const second = await call("POST", "/agent", { name: "second" });
	try {
		await call("POST", "/bootvisor/heartbeat", { agentId: first, hostname: "one" });
		await call("POST", "/bootvisor/ping", { agentId: second, hostname: "two" });
		await call("POST", "/bootvisor/ping", { agentId: first, hostname: "updated" });
		const hosts = await kvGet<Record<string, { hostname: string; lastHeartbeat: string }>>("magritte-coordinator", "bootvisor-hosts");
		expect(hosts?.[first]).toMatchObject({ hostname: "updated", lastHeartbeat: expect.any(String) });
		expect(hosts?.[second].hostname).toBe("two");
		expect(await call("GET", `/bootvisor/host/${first}`)).toMatchObject({ hostname: "updated" });
	} finally {
		await call("DELETE", `/agent/${first}`);
		await call("DELETE", `/agent/${second}`);
	}
});

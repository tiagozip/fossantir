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

test("configuration routes share state and replace the selected agent configuration", async () => {
	const agent = await call("POST", "/agents", { name: "config-test" });
	try {
		const legacy = { concurrency: 2 };
		await call("POST", `/bootvisor/${agent.rid}/config`, legacy);
		expect(await call("GET", `/bootvisor/${agent.rid}/config`)).toEqual(legacy);
		expect(await call("GET", `/bootvisor/${agent.rid}/configuration`)).toEqual(legacy);
		const updated = { concurrency: 5, environment: { mode: "test" } };
		await call("POST", `/bootvisor/${agent.rid}/configuration`, updated);
		expect(await call("GET", `/bootvisor/${agent.rid}/config`)).toEqual(updated);
		expect(await call("GET", `/bootvisor/${agent.rid}/configuration`)).toEqual(updated);
		const agents = await kvGet<Array<{ rid: string; bootvisorConfiguration: unknown }>>("magritte-coordinator", "agents");
		expect(agents?.find((item) => item.rid === agent.rid)?.bootvisorConfiguration).toEqual(updated);
	} finally {
		await call("DELETE", `/agents/${agent.rid}`);
	}
});

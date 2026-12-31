import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`/magritte-coordinator/api${path}`, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
	return (await dispatch(req, url, url.pathname))!;
};

test("bootvisor configuration aliases do not outlive their agent", async () => {
	const agent = await (await call("POST", "/agents", { name: "router-configuration" })).json();
	const config = { startup: { concurrency: 7 } };
	expect((await call("POST", `/bootvisor/${agent.rid}/configuration`, config)).status).toBe(200);
	expect(await (await call("GET", `/bootvisor/${agent.rid}/config`)).json()).toEqual(config);
	expect((await call("DELETE", `/agents/${agent.rid}`)).status).toBe(200);
	expect((await call("GET", `/bootvisor/${agent.rid}/config`)).status).toBe(404);
	expect((await call("POST", `/bootvisor/${agent.rid}/configuration`, config)).status).toBe(404);
});

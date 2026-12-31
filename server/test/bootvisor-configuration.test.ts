import { expect, test } from "bun:test";
import { kvGet } from "../db";
import type { Ctx } from "../router";
import service from "../services/magritte-coordinator";

const call = async (path: string, method = "GET", value: unknown = {}) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const response = await service.handle({
		url, path: url.pathname, method,
		req: new Request(url, { method }), body: async () => value,
	} satisfies Ctx);
	expect(response).toBeDefined();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: await response.json() };
};

test("bootvisor aliases share persisted agent configuration and isolate agents", async () => {
	const agent = (await call("/agents", "POST", { name: "bootvisor-test" })).body;
	const other = (await call("/agents", "POST", { name: "bootvisor-other" })).body;
	try {
		const legacy = { memoryMb: 128, environment: { MODE: "first" } };
		expect((await call(`/bootvisor/${agent.rid}/config`, "POST", legacy)).status).toBe(200);
		expect((await call(`/bootvisor/${agent.rid}/config`)).body).toEqual(legacy);
		expect((await call(`/bootvisor/${agent.rid}/configuration`)).body).toEqual(legacy);
		const updated = { memoryMb: 256, environment: { MODE: "second" } };
		expect((await call(`/bootvisor/${agent.rid}/configuration`, "POST", updated)).status).toBe(200);
		expect((await call(`/bootvisor/${agent.rid}/config`)).body).toEqual(updated);
		expect((await call(`/bootvisor/${agent.rid}/configuration`)).body).toEqual(updated);
		expect((await call(`/bootvisor/${other.rid}/configuration`)).body).toEqual({});
		const persisted = await kvGet<Array<{ rid: string; bootvisorConfiguration: unknown }>>("magritte-coordinator", "agents");
		expect(persisted?.find((item) => item.rid === agent.rid)?.bootvisorConfiguration).toEqual(updated);
		expect((await call(`/bootvisor/${agent.rid}/config`, "POST", [])).status).toBe(400);
		expect((await call(`/bootvisor/${agent.rid}/configuration`)).body).toEqual(updated);
		expect((await call(`/bootvisor/${agent.rid}/configuration`, "POST", {})).status).toBe(200);
		expect((await call(`/bootvisor/${agent.rid}/config`)).body).toEqual({});
		const cleared = await kvGet<Array<{ rid: string; bootvisorConfiguration: unknown }>>("magritte-coordinator", "agents");
		expect(cleared?.find((item) => item.rid === agent.rid)?.bootvisorConfiguration).toEqual({});
		expect((await call("/bootvisor/unknown/config")).status).toBe(404);
	} finally {
		await call(`/agents/${agent.rid}`, "DELETE");
		await call(`/agents/${other.rid}`, "DELETE");
	}
});

import { expect, test } from "bun:test";
import { kvGet } from "../db";
import simulationV2 from "../services/simulation-v2";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await simulationV2.handle({
		path: url.pathname,
		method,
		url,
		req: new Request(url),
		body: async () => input,
	});
	expect(response).toBeDefined();
	return response as Response;
};

test("simulation v2 persists requests, computes views, updates and cancels batches", async () => {
	const request = {
		options: { timeSelection: { type: "pointInTime", timestamp: "2026-01-01T00:00:00Z" } },
		simulations: [{ config: ["model-a", "model-b"], overrides: [{ parameter: "rate", value: 7 }] }],
	};
	const rid = await (await call("POST", "/simulation/v2/simulate", request)).json();
	expect(rid).toStartWith("ri.simulation.main.batch.");
	expect(await (await call("GET", `/simulation/v2/${rid}/request`)).json()).toEqual(request);
	const summary = await (await call("GET", `/simulation/v2/${rid}/summary`)).json();
	expect(summary.simulations[0].success.simulation.config).toEqual(["model-a", "model-b"]);
	const graph = await (await call("GET", `/simulation/v2/${rid}/graph`)).json();
	expect(Object.keys(graph.nodes)).toEqual(["simulation-0"]);
	const graphV2 = await (await call("GET", `/simulation/v2/${rid}/graphV2`)).json();
	expect(graphV2.nodes["simulation-0"].graphVersion).toBe(2);
	const mapping = await (await call("POST", "/simulation/v2/simulate/mappings", request)).json();
	expect(mapping.map((item: { configRid: string }) => item.configRid)).toEqual(["model-a", "model-b"]);
	const mappingV2 = await (await call("POST", "/simulation/v2/simulate/mappingsV2", request)).json();
	expect(mappingV2[0].mappingVersion).toBe(2);
	expect((await call("POST", `/simulation/v2/${rid}`, { output: 42 })).status).toBe(204);
	const stored = await kvGet<{ results: Record<string, unknown> }>("simulation-v2", `batch:${rid}`);
	expect(stored?.results[rid]).toEqual({ output: 42 });
	expect((await call("DELETE", `/simulation/v2/simulate/${rid}`)).status).toBe(204);
	expect((await (await call("GET", `/simulation/v2/${rid}/summary`)).json()).status).toBe("CANCELED");
});

import { kvGet, kvSet } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/simulation/v2";

type SimulationBatch = {
	rid: string;
	request: Record<string, unknown>;
	createdAt: string;
	status: "FINISHED" | "CANCELED";
	results: Record<string, unknown>;
};

const batchKey = (rid: string) => `batch:${rid}`;
const load = (rid: string) => kvGet<SimulationBatch>("simulation-v2", batchKey(rid));
const save = (batch: SimulationBatch) => kvSet("simulation-v2", batchKey(batch.rid), batch);
const objectInput = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const mappings = (input: Record<string, unknown>, v2: boolean) => {
	const simulations = Array.isArray(input.simulations) ? input.simulations : [];
	return simulations.flatMap((simulation, simulationIndex) => {
		if (!objectInput(simulation)) return [];
		const configs = Array.isArray(simulation.config) ? simulation.config : [];
		return configs.map((configRid, modelIndex) => ({
			configRid,
			modelIndex,
			simulationIndex,
			inputMappings: Array.isArray(simulation.overrides) ? simulation.overrides : [],
			result: null,
			...(v2 ? { mappingVersion: 2 } : {}),
		}));
	});
};

const graphFor = (batch: SimulationBatch, v2: boolean) => {
	const simulations = Array.isArray(batch.request.simulations) ? batch.request.simulations : [];
	const nodes = Object.fromEntries(
		simulations.map((simulation, index) => {
			const id = `simulation-${index}`;
			return [
				id,
				{
					id,
					graph: {
						nodes: {
							[id]: {
								data: { type: "simulation", simulation },
								metadata: { simulationIndices: [index], modelIndex: index },
							},
						},
						edges: [],
					},
					results: batch.results,
					...(v2 ? { graphVersion: 2 } : {}),
				},
			];
		}),
	);
	return { nodes, edges: [], status: batch.status };
};

export default {
	name: "simulation-v2",
	prefix,
	async handle({ path, method, body }) {
		const route = path.slice(prefix.length);
		if (method === "POST" && route === "/simulate") {
			const input = await body();
			if (!objectInput(input) || !Array.isArray(input.simulations)) return invalidArgument();
			const rid = `ri.simulation.main.batch.${crypto.randomUUID()}`;
			await save({ rid, request: input, createdAt: new Date().toISOString(), status: "FINISHED", results: {} });
			return json(rid);
		}
		if (method === "POST" && (route === "/simulate/mappings" || route === "/simulate/mappingsV2")) {
			const input = await body();
			if (!objectInput(input) || !Array.isArray(input.simulations)) return invalidArgument();
			const result = mappings(input, route.endsWith("V2"));
			await kvSet("simulation-v2-mappings", route, { request: input, result });
			return json(result);
		}
		const cancel = /^\/simulate\/([^/]+)$/.exec(route);
		if (method === "DELETE" && cancel) {
			const batch = await load(decodeURIComponent(cancel[1]));
			if (!batch) return resourceNotFound();
			batch.status = "CANCELED";
			await save(batch);
			return new Response(null, { status: 204 });
		}
		const child = /^\/([^/]+)\/(summary|graphV2|graph|request)$/.exec(route);
		if (method === "GET" && child) {
			const batch = await load(decodeURIComponent(child[1]));
			if (!batch) return resourceNotFound();
			if (child[2] === "request") return json(batch.request);
			if (child[2] === "summary") {
				const simulations = (batch.request.simulations as unknown[]).map((simulation, index) =>
					batch.status === "CANCELED"
						? { type: "failure", failure: { reason: "CANCELED", simulationIndex: index } }
						: { type: "success", success: { simulation, simulationIndex: index, mappings: mappings(batch.request, true) } },
				);
				return json({ simulationBatchRid: batch.rid, status: batch.status, simulations, createdAt: batch.createdAt });
			}
			return json(graphFor(batch, child[2] === "graphV2"));
		}
		const update = /^\/([^/]+)$/.exec(route);
		if (method === "POST" && update) {
			const input = await body();
			if (!objectInput(input)) return invalidArgument();
			const rid = decodeURIComponent(update[1]);
			const batch = await load(rid);
			if (!batch) return resourceNotFound();
			batch.results[rid] = input;
			await save(batch);
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;

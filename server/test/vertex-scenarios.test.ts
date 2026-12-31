import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Service } from "../router";

process.env.FOSSANTIR_VERTEX_DB ??= join(
	tmpdir(),
	`vertex-scenarios-${crypto.randomUUID()}.sqlite`,
);
const { aiFdeModelGraphs, forks, modelGraphs, scenarios } = await import("../services/vertex");

const call = async (
	service: Service,
	prefix: string,
	path: string,
	method: string,
	payload?: unknown,
) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return {
		status: response.status,
		data: response.status === 204 ? undefined : await response.json(),
	};
};

test("vertex scenarios persist, runs return wrapped status, and results execute the model graph", async () => {
	const modelGraphRid = (
		await call(
			modelGraphs,
			"/opus-server/api/model-graph",
			"",
			"POST",
			{
				nodes: {
					root: { type: "input" },
					a: { type: "configRid", configRid: "ri.models.main.config.a" },
					b: { type: "configRid", configRid: "ri.models.main.config.b" },
				},
				edges: [
					{ origin: "root", destination: "b" },
					{ origin: "b", destination: "a" },
				],
			},
		)
	).data as string;
	expect(modelGraphRid).toMatch(/^ri\.opus\.main\.model-graph\./);

	const created = await call(
		scenarios,
		"/opus-server/api/scenarios/v2",
		"/scenario",
		"POST",
		{
			scenario: {
				actions: [{ actionRid: "ri.actions.main.action.1" }],
				modelGraphLocator: { type: "modelGraphRid", modelGraphRid },
				forkOverrides: { objectProperties: { "ri.obj.1": { revenue: 42 } } },
			},
			persistence: { type: "save" },
		},
	);
	expect(created.status).toBe(200);
	const scenarioRid = created.data.scenario.scenarioRid as string;
	const loaded = await call(
		scenarios,
		"/opus-server/api/scenarios/v2",
		`/scenario/${encodeURIComponent(scenarioRid)}`,
		"GET",
	);
	expect(loaded.data.scenario.modelGraphLocator).toEqual({
		type: "modelGraphRid",
		modelGraphRid,
	});

	const runCreated = await call(
		scenarios,
		"/opus-server/api",
		"/scenarios/v2/run",
		"POST",
		{
			scenarioRid,
			domains: { geography: ["US"] },
			role: "planner",
			asOf: "2026-01-01T00:00:00.000Z",
			persistence: { type: "save" },
		},
	);
	expect(runCreated.status).toBe(200);
	const scenarioRunRid = runCreated.data.scenarioRun.scenarioRunRid as string;

	const saved = await call(scenarios, "/opus-server/api", "/scenarios/v2/run/save", "POST", {
		scenarioRun: { ...runCreated.data.scenarioRun, domains: { geography: ["CA"] } },
	});
	expect(saved.data.scenarioRun.scenarioRunRid).toBe(scenarioRunRid);
	const runLoaded = await call(
		scenarios,
		"/opus-server/api",
		`/scenarios/v2/run/${scenarioRunRid}`,
		"GET",
	);
	expect(runLoaded.data.scenarioRun.scenarioRunRid).toBe(scenarioRunRid);
	expect(runLoaded.data.scenarioRun.domains).toEqual({ geography: ["CA"] });
	expect(runLoaded.data.scenarioRun.chainingRole).toBe("planner");

	const debug = await call(
		scenarios,
		"/opus-server/api",
		`/scenarios/v2/run/${scenarioRunRid}/debug`,
		"GET",
	);
	expect(Object.keys(debug.data.nodes).sort()).toEqual(["a", "b"]);
	expect(debug.data.nodes.a.finishedAt).toBeString();

	const result = await call(
		scenarios,
		"/opus-server/api",
		`/scenarios/v2/run/${scenarioRunRid}/result`,
		"GET",
	);
	expect(result.data.result.type).toBe("success");
	const { success } = result.data.result;
	expect(Object.keys(success.modelInputForks).sort()).toEqual(["a", "b"]);
	const output = await call(
		forks,
		"/opus-server/api/fork",
		`/${encodeURIComponent(success.outputForkRid)}/view`,
		"GET",
	);
	expect(output.data.fork.objectProperties).toEqual({
		"ri.obj.1": { revenue: 42 },
	});
	const again = await call(
		scenarios,
		"/opus-server/api/scenarios/v2",
		`/run/${encodeURIComponent(scenarioRunRid)}/result`,
		"GET",
	);
	expect(again.data.result.success.outputForkRid).toBe(success.outputForkRid);
	const reloaded = await call(
		scenarios,
		"/opus-server/api/scenarios/v2",
		`/run/${encodeURIComponent(scenarioRunRid)}`,
		"GET",
	);
	expect(reloaded.data.scenarioRun.execution).toBeUndefined();

	const resolved = await call(
		aiFdeModelGraphs,
		"/ai-fde/api",
		`/model-graph/scenario/run/${encodeURIComponent(scenarioRunRid)}`,
		"GET",
	);
	expect(resolved.status).toBe(200);
	expect(resolved.data.modelGraphRid).toBe(modelGraphRid);
	expect(resolved.data.edges).toEqual([
		{ origin: "root", destination: "b" },
		{ origin: "b", destination: "a" },
	]);
});

test("vertex scenario runs fail terminally on a cyclic model graph", async () => {
	const modelGraphRid = (
		await call(modelGraphs, "/opus-server/api/model-graph", "", "POST", {
			nodes: {
				a: { type: "configRid", configRid: "ri.models.main.config.a" },
				b: { type: "configRid", configRid: "ri.models.main.config.b" },
			},
			edges: [
				{ origin: "a", destination: "b" },
				{ origin: "b", destination: "a" },
			],
		})
	).data as string;
	const created = await call(scenarios, "/opus-server/api/scenarios/v2", "/scenario", "POST", {
		scenario: { modelGraphLocator: { type: "modelGraphRid", modelGraphRid } },
	});
	const run = await call(scenarios, "/opus-server/api/scenarios/v2", "/run", "POST", {
		scenarioRid: created.data.scenario.scenarioRid,
	});
	const result = await call(
		scenarios,
		"/opus-server/api/scenarios/v2",
		`/run/${encodeURIComponent(run.data.scenarioRun.scenarioRunRid)}/result`,
		"GET",
	);
	expect(result.data.result.failure.runtime.error.message).toBe("Cycle in model graph");
});

test("vertex scenario save upserts by rid and apply materialises the overrides into a fork", async () => {
	const saved = await call(scenarios, "/opus-server/api", "/scenarios/v2/scenario/save", "POST", {
		scenario: {
			forkOverrides: {
				objectProperties: { "ri.obj.7": { qty: 3 } },
				seriesOverrides: { "ri.series.1": [1, 2] },
			},
		},
	});
	const scenarioRid = saved.data.scenario.scenarioRid as string;
	expect(scenarioRid).toMatch(/^ri\.opus\.main\.scenario\./);
	const resaved = await call(scenarios, "/opus-server/api", "/scenarios/v2/scenario/save", "POST", {
		scenario: { scenarioRid, forkOverrides: { objectProperties: { "ri.obj.7": { qty: 9 } } } },
	});
	expect(resaved.data.scenario.scenarioRid).toBe(scenarioRid);
	const applied = await call(scenarios, "/opus-server/api", `/scenarios/v2/scenario/${scenarioRid}/apply`, "POST", {});
	expect(applied.data.fork.forkRid).toMatch(/^ri\.opus\.main\.fork\./);
	expect(applied.data.fork.objectProperties).toEqual({ "ri.obj.7": { qty: 9 } });
	const view = await call(forks, "/opus-server/api/fork", `/${encodeURIComponent(applied.data.fork.forkRid)}/view`, "GET");
	expect(view.data.fork.objectProperties).toEqual({ "ri.obj.7": { qty: 9 } });
	const missing = await call(scenarios, "/opus-server/api", "/scenarios/v2/scenario/ri.opus.main.scenario.none/apply", "POST", {});
	expect(missing.status).toBe(404);
});

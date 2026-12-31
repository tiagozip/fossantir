import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Ctx } from "../router";

const directory = mkdtempSync(join(tmpdir(), "vertex-test-"));
process.env.FOSSANTIR_VERTEX_DB = join(directory, "graphs.sqlite");
const {
	default: service,
	forks,
	renameVertexGraph,
	modelGraphs,
	scenarios,
} = await import("./vertex");
const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost/opus-server/api/graph/v2${path}`);
	const ctx: Ctx = {
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	};
	const response = await service.handle(ctx);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return {
		status: response.status,
		value: response.status === 204 ? undefined : await response.json(),
	};
};

const input = {
	name: "Airport graph",
	parentFolderRid: "ri.compass.main.folder.proj-demo",
	graphState: { notes: { notes: {}, componentRootIdToNotes: {} } },
	subGraphs: {
		root: { subGraphType: "GRAPH", displayName: "Airports", components: {} },
	},
};

let rid: string;
test("create and read a graph using the client wrapper", async () => {
	const created = await call("/graph", "POST", input);
	expect(created.status).toBe(200);
	rid = created.value.graphRid;
	expect(rid.startsWith("ri.opus.main.graph.")).toBe(true);
	const loaded = await call(`/graph/${rid}`, "GET");
	expect(loaded.value.graph.subGraphs.root).toMatchObject({
		subGraph: {
			...input.subGraphs.root,
			componentRootBackings: { nodes: {}, edges: {} },
		},
	});
	expect(loaded.value.graph.graphState).toEqual(input.graphState);
	expect(loaded.value.graph.metadata.publishedStatus).toEqual({
		type: "draft",
		draft: { publishedToGraphPointerRids: [] },
	});
});

test("replace graph contents and duplicate independently", async () => {
	const updated = {
		...input,
		subGraphs: {
			root: { ...input.subGraphs.root, displayName: "Updated airports" },
		},
	};
	expect((await call(`/graph/${rid}`, "PUT", updated)).status).toBe(200);
	const duplicate = await call(`/graph/${rid}/duplicate`, "POST", {
		name: "Copy",
		parentFolderRid: input.parentFolderRid,
	});
	expect(duplicate.value.graphRid).not.toBe(rid);
	expect(
		(await call(`/graph/${duplicate.value.graphRid}`, "GET")).value.graph
			.subGraphs.root.subGraph.displayName,
	).toBe("Updated airports");
	await call(`/graph/${rid}`, "PUT", input);
	expect(
		(await call(`/graph/${duplicate.value.graphRid}`, "GET")).value.graph
			.subGraphs.root.subGraph.displayName,
	).toBe("Updated airports");
});

test("reject missing graphs and malformed writes", async () => {
	expect((await call("/graph", "POST", input)).status).toBe(409);
	expect((await call("/graph/missing", "GET")).status).toBe(404);
	expect(
		(await call("/graph", "POST", { ...input, subGraphs: [] })).status,
	).toBe(400);
	expect(
		(await call("/graph", "POST", { ...input, parentFolderRid: "missing" }))
			.status,
	).toBe(404);
	expect((await call("/graph", "POST", { ...input, name: "" })).status).toBe(
		400,
	);
});

test("rename a graph and reject conflicting names", () => {
	expect(renameVertexGraph(rid, "Renamed airport graph")?.name).toBe(
		"Renamed airport graph",
	);
	expect(renameVertexGraph(rid, "Copy")).toBeUndefined();
	expect(renameVertexGraph(rid, "")).toBeUndefined();
});

test("persist graph and UI state across process reload", async () => {
	const state = { graphRid: rid, selectedGraphId: "root" };
	expect((await call("/state/test", "PUT", state)).status).toBe(204);
	const process = Bun.spawn(
		[
			"bun",
			"-e",
			`const service = (await import(${JSON.stringify(join(import.meta.dir, "vertex.ts"))})).default; const response = await service.handle({path:"/opus-server/api/graph/v2/state/test",method:"GET"}); console.log(await response.text()); const graph = await service.handle({path:${JSON.stringify(`/opus-server/api/graph/v2/graph/${rid}`)},method:"GET"}); console.log(await graph.text()); console.log((await import(${JSON.stringify(join(import.meta.dir, "../lib/store.ts"))})).byRid(${JSON.stringify(rid)}).name);`,
		],
		{
			stdout: "pipe",
			stderr: "pipe",
			env: {
				...Bun.env,
				FOSSANTIR_VERTEX_DB: join(directory, "graphs.sqlite"),
			},
		},
	);
	const output = await new Response(process.stdout).text();
	expect(await process.exited).toBe(0);
	const [stateLine, graphLine, storedName] = output.trim().split("\n");
	const storedState = JSON.parse(stateLine);
	const storedGraph = JSON.parse(graphLine);
	expect(storedName).toBe("Renamed airport graph");
	expect(storedState).toEqual(state);
	expect(storedGraph.graph.metadata.graphRid).toBe(rid);
	expect(storedGraph.graph.subGraphs.root.subGraph.displayName).toBe(
		"Airports",
	);
});

test("store model graphs using a scalar resource identifier", async () => {
	const payload = { nodes: {}, edges: [], persistence: {} };
	const url = new URL("http://localhost/opus-server/api/model-graph");
	const ctx: Ctx = {
		req: new Request(url),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => payload,
	};
	const response = await modelGraphs.handle(ctx);
	const rid = await response?.json();
	expect(typeof rid).toBe("string");
	const loaded = await modelGraphs.handle({
		...ctx,
		method: "GET",
		path: `${url.pathname}/${rid}`,
	});
	expect(await loaded?.json()).toEqual({ ...payload, modelGraphRid: rid });
});

test("scenarios and runs persist and execute through the passthrough runner", async () => {
	const call = async (
		service: typeof scenarios | typeof modelGraphs | typeof forks,
		prefix: string,
		method: string,
		path: string,
		payload?: unknown,
	) => {
		const url = new URL(`http://localhost${prefix}${path}`);
		const response = await service.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method,
			body: async () => payload,
		});
		return { status: response?.status, data: await response?.json() };
	};
	const graph = await call(
		modelGraphs,
		"/opus-server/api/model-graph",
		"POST",
		"",
		{ nodes: { n0: { type: "configRid", configRid: "ri.x" } }, edges: [] },
	);
	const base = "/opus-server/api/scenarios/v2";
	const created = await call(scenarios, base, "POST", "/scenario", {
		scenario: {
			actions: [],
			modelGraphLocator: { type: "modelGraphRid", modelGraphRid: graph.data },
			forkOverrides: {},
		},
		persistence: { type: "ttl", ttl: 3600 },
	});
	const scenarioRid = created.data.scenario.scenarioRid as string;
	expect(scenarioRid).toStartWith("ri.opus.main.scenario.");
	const loaded = await call(scenarios, base, "GET", `/scenario/${scenarioRid}`);
	expect(loaded.data.scenario.modelGraphLocator.modelGraphRid).toBe(graph.data);
	const saved = await call(scenarios, base, "POST", "/scenario/save", {
		scenario: {
			scenarioRid,
			actions: [{ action: { type: "noop" } }],
			modelGraphLocator: { type: "modelGraphRid", modelGraphRid: graph.data },
			forkOverrides: {
				objectProperties: { "ri.object": { prop: { type: "string", string: "x" } } },
				seriesOverrides: {
					"ri.series": {
						type: "map",
						map: [
							{
								key: { type: "datetime", datetime: "2025-01-01T00:00:00.000Z" },
								value: { type: "double", double: 1 },
							},
						],
					},
				},
			},
		},
	});
	expect(saved.data.scenario.scenarioRid).toBe(scenarioRid);
	const applied = await call(
		scenarios,
		base,
		"POST",
		`/scenario/${encodeURIComponent(scenarioRid)}/apply`,
	);
	expect(applied.data.fork.forkRid).toStartWith("ri.opus.main.fork.");
	expect(applied.data.fork.objectProperties["ri.object"].prop.string).toBe("x");
	const forkViewResponse = await call(
		forks,
		"/opus-server/api/fork",
		"GET",
		`/${encodeURIComponent(applied.data.fork.forkRid)}/view`,
	);
	expect(forkViewResponse.data).toEqual(applied.data);
	expect((await call(forks, "/opus-server/api/fork", "GET", "/ri.nope/view")).status).toBe(404);
	expect((await call(scenarios, base, "GET", "/scenario/ri.nope")).status).toBe(404);
	expect((await call(scenarios, base, "POST", "/scenario", {})).status).toBe(400);
	expect(
		(await call(scenarios, base, "POST", "/run", { scenarioRid: "ri.nope" })).status,
	).toBe(404);

	const run = await call(scenarios, base, "POST", "/run", {
		scenarioRid,
		domains: {},
		asOf: "2025-01-01T00:00:00.000Z",
	});
	const runRid = run.data.scenarioRun.scenarioRunRid as string;
	const savedRun = await call(scenarios, base, "POST", "/run/save", {
		scenarioRun: {
			scenarioRunRid: runRid,
			scenarioRid,
			domains: { domain: { objectSet: { type: "base", base: { objectTypeId: "x" } } } },
			asOf: "2025-01-01T00:00:00.000Z",
		},
	});
	expect(savedRun.data.scenarioRun.scenarioRunRid).toBe(runRid);
	const fetched = await call(scenarios, base, "GET", `/run/${runRid}`);
	expect(fetched.data.scenarioRun.scenarioRid).toBe(scenarioRid);
	expect(fetched.data.scenarioRun.asOf).toBe("2025-01-01T00:00:00.000Z");
	const result = await call(scenarios, base, "GET", `/run/${runRid}/result`);
	expect(result.data.result.type).toBe("success");
	expect(result.data.result.success.outputForkRid).toStartWith("ri.opus.main.fork.");
	expect(
		Object.keys((await call(scenarios, base, "GET", `/run/${runRid}/debug`)).data.nodes),
	).toEqual(["n0"]);
	const runGraph = await call(
		modelGraphs,
		"/opus-server/api/model-graph",
		"GET",
		`/scenario/run/${runRid}`,
	);
	expect(runGraph.data.modelGraphRid).toBe(graph.data);
	expect(
		(await call(modelGraphs, "/opus-server/api/model-graph", "GET", "/scenario/run/ri.nope")).data,
	).toBeNull();
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

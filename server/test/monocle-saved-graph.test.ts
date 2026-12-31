import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { call } from "./conjure-call";

registerExtraSeed();
const { default: service } = await import("../services/monocle");

test("legacy saved graph save and reads use the shared graph store", async () => {
	const graph = {
		graphNodes: { "ri.foundry.main.dataset.orders": { x: 4, y: 7 } },
		datasetBranchConfiguration: { branch: "develop", fallbackBranches: ["master"] },
		textNodes: [],
	};
	const saved = await (
		await call(service, "POST", "/monocle/api/graph", {
			name: `Legacy lineage ${crypto.randomUUID()}`,
			parentFolder: "ri.compass.main.folder.proj-demo",
			graph,
		})
	).json();
	expect(saved.graphType).toBe("COMPASS");
	expect(await (await call(service, "GET", `/monocle/api/graph/writePermission/${saved.rid}`)).json()).toBe(true);
	expect(await (await call(service, "GET", "/monocle/api/graph/writePermission/missing")).json()).toBe(false);
	const loaded = await (await call(service, "GET", `/monocle/api/graph/${saved.rid}`)).json();
	expect(loaded.graph.graphNodes).toEqual(graph.graphNodes);
	const v2 = await (await call(service, "GET", `/monocle/api/graph/v2/${saved.rid}`)).json();
	expect(v2.graph.branch).toBe("develop");
	expect(v2.graph.fallbackBranches).toEqual(["master"]);
	const replacement = { ...graph, graphNodes: { "ri.foundry.main.dataset.products": { x: 9, y: 2 } } };
	const updated = await (await call(service, "POST", "/monocle/api/graph", {
		rid: saved.rid, name: saved.name, graph: replacement, oldVersion: saved.version,
	})).json();
	expect(updated.rid).toBe(saved.rid);
	expect(updated.version).not.toBe(saved.version);
	expect((await (await call(service, "GET", `/monocle/api/graph/${saved.rid}`)).json()).graph.graphNodes).toEqual(replacement.graphNodes);
	const shared = await (await call(service, "POST", "/monocle/api/graph/quick-save", graph)).json();
	expect(shared.graphType).toBe("QUICK_SHARE");
	expect((await (await call(service, "GET", `/monocle/api/graph/${shared.rid}`)).json()).rid).toBe(shared.rid);
	expect((await call(service, "GET", "/monocle/api/graph/v2/ri.monocle.main.graph.missing")).status).toBe(404);
});

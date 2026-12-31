import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();

test("ModelGraphService temporary graphs preserve nodes and edges in the existing graph store", async () => {
	const url = new URL("http://localhost/ai-fde/api/model-graph/temporary");
	const nodes = { source: { modelVersionRid: "ri.models.main.model-version.source" }, output: { modelVersionRid: "ri.models.main.model-version.output" } };
	const edges = [{ source: "source", target: "output" }];
	const created = await dispatch(new Request(url, { method: "POST", body: JSON.stringify({ nodes, edges }) }), url, url.pathname);
	if (!created) throw new Error("missing graph handler");
	expect(created.status).toBe(200);
	const rid = await created.json();
	expect(rid).toStartWith("ri.opus.main.model-graph.");
	const readUrl = new URL(`http://localhost/ai-fde/api/model-graph/${rid}`);
	const read = await dispatch(new Request(readUrl), readUrl, readUrl.pathname);
	if (!read) throw new Error("missing graph read handler");
	expect(read.status).toBe(200);
	const graph = await read.json();
	expect(graph.nodes).toEqual(nodes);
	expect(graph.edges).toEqual(edges);
	expect(graph.modelGraphRid).toBe(rid);
});

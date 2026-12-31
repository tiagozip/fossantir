import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kvGet } from "../db";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const directory = mkdtempSync(join(tmpdir(), "graph-v2-"));
process.env.FOSSANTIR_VERTEX_DB = join(directory, "vertex.sqlite");
beforeAll(loadServices);
const contractPaths = [
	"/graph/v2/graph/{graphRid}/{versionNumber}",
	"/graph/v2/graph/{graphRid}/{versionNumber}/{autosaveIndex}/revert",
	"/graph/v2/graph/{graphRid}/{versionNumber}/autosave/{autosaveIndex}",
	"/graph/v2/graph/{graphRid}/{versionNumber}/revert",
	"/graph/v2/graph/{graphRid}/autosaveConfig",
	"/graph/v2/graph/{graphRid}/enableVersioning",
	"/graph/v2/graph/published/{graphRid}",
	"/graph/v2/legacy-graph/{graphRid}",
	"/graph/v2/template",
	"/graph/v2/template/{graphTemplateRid}",
	"/graph/v2/template/{graphTemplateRid}/duplicate",
	"/graph/v2/template/metadata/{graphTemplateRid}",
	"/graph/v2/templates",
	"/graph/v2/graph/{graphRid}/metadata",
	"/graph/v2/graph/{graphRid}/publish",
	"/graph/v2/graph/{graphRid}/revert",
	"/graph/v2/graph/{resourceRid}/duplicate",
	"/graph/v2/graphs",
	"/graph/v2/graphs/metadata",
	"/graph/v2/pointer",
	"/graph/v2/pointer/{graphPointerRid}",
	"/graph/v2/pointer/{graphPointerRid}/graph",
	"/graph/v2/pointer/{graphPointerRid}/history",
	"/graph/v2/pointer/{projectRid}/subject/{objectRid}",
	"/graph/v2/pointer/object-type/{objectTypeRid}",
	"/graph/v2/pointer/object/{objectRid}",
	"/graph/v2/pointers",
	"/graph/v2/state/{uiStateId}",
];
expect(contractPaths).toHaveLength(28);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost/opus-server/api/graph/v2${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	const operationPath = `/graph/v2${path}`;
	const matched = contractPaths.some((template) =>
		new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(operationPath),
	);
	if (!response || (!matched && path !== "/graph" && !/^\/graph\/[^/]+$/.test(path)))
		throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
};
const parentFolderRid = (resources.find((r) => r.type === "compass-project") as { rid: string }).rid;
const input = (name: string, marker = "initial") => ({
	name, parentFolderRid, graphState: { marker },
	subGraphs: { root: { displayName: marker, components: {} } },
});
const create = async (name: string) => (await call("/graph", "POST", input(name))).data.graphRid as string;

test("versioning snapshots manual saves and autosaves and restores each independently", async () => {
	const rid = await create("versioned graph");
	const enabled = await call(`/graph/${rid}/enableVersioning`, "POST", { changelog: "first", autosaveConfig: { delay: 30, maximumCount: 5 } });
	expect(enabled.status).toBe(200);
	expect(enabled.data.versionHistory[0]).toMatchObject({ versionNumber: 1, changelog: "first" });
	const auto = await call(`/graph/${rid}`, "PUT", { ...input("", "autosaved"), isAutosave: true });
	expect(auto.data.autosaveHistory[0]).toMatchObject({ mostRecentManualSave: 1, autosavesSinceLastManualSave: 1 });
	const manual = await call(`/graph/${rid}`, "PUT", { ...input("", "manual"), changelog: "second" });
	expect(manual.data.versionHistory.map((v: { versionNumber: number }) => v.versionNumber)).toEqual([1, 2]);
	const first = await call(`/graph/${rid}/1`, "GET");
	expect(first.status).toBe(200);
	expect(first.data.graph.graphState.marker).toBe("initial");
	const saved = await call(`/graph/${rid}/1/autosave/1`, "GET");
	expect(saved.status).toBe(200);
	expect(saved.data.graph.graphState.marker).toBe("autosaved");
	const revertAuto = await call(`/graph/${rid}/1/1/revert`, "PUT");
	expect(revertAuto.status).toBe(200);
	expect(revertAuto.data.graph.graphState.marker).toBe("autosaved");
	expect((await call(`/graph/${rid}`, "GET")).data.graph.graphState.marker).toBe("autosaved");
	const revertVersion = await call(`/graph/${rid}/1/revert`, "PUT");
	expect(revertVersion.status).toBe(200);
	expect(revertVersion.data.graph.graphState.marker).toBe("initial");
	expect(revertVersion.data.graph.versionHistory).toHaveLength(4);
	expect((await call(`/graph/${rid}/2`, "GET")).data.graph.graphState.marker).toBe("manual");
	expect((await call(`/graph/${rid}/999`, "GET")).status).toBe(404);
	const config = { delay: 60, maximumCount: 2 };
	expect((await call(`/graph/${rid}/autosaveConfig`, "PUT", config)).status).toBe(200);
	expect((await kvGet<{ config: unknown }>("vertex-graph-versions", rid))?.config).toEqual(config);
	const legacy = await call(`/legacy-graph/${rid}`, "GET");
	expect(legacy.status).toBe(200);
	expect(legacy.data.graph.graphState.marker).toBe("initial");
	await call(`/graph/${rid}`, "PUT", input("", "later"));
	expect((await call(`/legacy-graph/${rid}`, "GET")).data.graph.graphState.marker).toBe("later");
	expect((await call(`/graph/${rid}/1`, "GET")).data.graph.graphState.marker).toBe("initial");
	for (const marker of ["retained-a", "retained-b", "retained-c"]) {
		expect((await call(`/graph/${rid}`, "PUT", { ...input("", marker), isAutosave: true })).status).toBe(200);
	}
	const retained = await kvGet<{ autosaves: { graph: { graphState: { marker: string } } }[] }>("vertex-graph-versions", rid);
	expect(retained?.autosaves.map((entry) => entry.graph.graphState.marker)).toEqual(["retained-b", "retained-c"]);
	expect((await call(`/graph/${rid}/1/autosave/1`, "GET")).status).toBe(404);
	expect((await call(`/graph/${rid}/1`, "GET")).data.graph.graphState.marker).toBe("initial");
	expect((await call(`/graph/${rid}/autosaveConfig`, "PUT", { delay: 15, maximumCount: 1 })).status).toBe(200);
	const trimmed = await kvGet<{ autosaves: { graph: { graphState: { marker: string } } }[] }>("vertex-graph-versions", rid);
	expect(trimmed?.autosaves.map((entry) => entry.graph.graphState.marker)).toEqual(["retained-c"]);
	for (const marker of ["reenabled-a", "reenabled-b"]) {
		expect((await call(`/graph/${rid}`, "PUT", { ...input("", marker), isAutosave: true })).status).toBe(200);
	}
	expect((await call(`/graph/${rid}/autosaveConfig`, "PUT", { delay: 15, maximumCount: 3 })).status).toBe(200);
	expect((await call(`/graph/${rid}`, "PUT", { ...input("", "reenabled-c"), isAutosave: true })).status).toBe(200);
	const reenabled = await call(`/graph/${rid}/enableVersioning`, "POST", { changelog: "idempotent", autosaveConfig: { delay: 10, maximumCount: 1 } });
	expect(reenabled.data.versionHistory).toHaveLength(5);
	expect(reenabled.data.autosaveHistory).toHaveLength(1);
});

test("graph batches filter missing identifiers and duplicates own independent definitions", async () => {
	const rid = await create("batch graph");
	const copied = await call(`/graph/${rid}/duplicate`, "POST", { name: "batch copy", parentFolderRid });
	expect(copied.status).toBe(200);
	const copyRid = copied.data.graphRid;
	await call(`/graph/${rid}`, "PUT", input("", "changed"));
	const batch = await call("/graphs", "POST", { graphRids: [rid, copyRid, "missing"] });
	expect(batch.status).toBe(200);
	expect(Object.keys(batch.data.graphs)).toEqual([rid, copyRid]);
	expect(batch.data.graphs[rid].graphState.marker).toBe("changed");
	expect(batch.data.graphs[copyRid].graphState.marker).toBe("initial");
	const metadata = await call("/graphs/metadata", "POST", { graphRids: [rid, "missing"] });
	expect(metadata.status).toBe(200);
	expect(Object.keys(metadata.data.graphMetadata)).toEqual([rid]);
	expect(metadata.data.graphMetadata[rid].graphRid).toBe(rid);
	const single = await call(`/graph/${rid}/metadata`, "GET");
	expect(single.status).toBe(200);
	expect(single.data.graphMetadata).toEqual(metadata.data.graphMetadata[rid]);
	const state = { graphRid: rid, selection: ["root"] };
	await call("/state/test-ui-state", "PUT", state);
	const loaded = await call("/state/test-ui-state", "GET");
	expect(loaded.status).toBe(200);
	expect(loaded.data).toEqual(state);
	await call("/state/test-ui-state", "PUT", { ...state, selection: [] });
	expect((await call("/state/test-ui-state", "GET")).data.selection).toEqual([]);
});

test("templates persist definitions, derive metadata, update, batch and duplicate independently", async () => {
	const definition = { name: "Flight template", parentFolderRid, parameters: { p: { type: "string" } }, subGraphs: { root: { consumableObjectTypes: [{ objectType: "ri.ontology.main.object-type.flights" }], displayName: "Flights" } } };
	const created = await call("/template", "POST", definition);
	expect(created.status).toBe(200);
	const rid = created.data.graphTemplateRid;
	const loaded = await call(`/template/${rid}`, "GET");
	expect(loaded.status).toBe(200);
	expect(loaded.data).toEqual({ ...definition, rid });
	expect(await kvGet("vertex-graph-template", rid)).toEqual(loaded.data);
	const metadata = await call(`/template/metadata/${rid}`, "GET");
	expect(metadata.status).toBe(200);
	expect(metadata.data.objectTypes).toEqual(["ri.ontology.main.object-type.flights"]);
	const copied = await call(`/template/${rid}/duplicate`, "POST", { name: "Flight template copy", parentFolderRid });
	expect(copied.status).toBe(200);
	const copyRid = copied.data.graphTemplateRid;
	expect(copyRid).not.toBe(rid);
	expect((await call(`/template/${rid}`, "PUT", { parameters: {}, subGraphs: { root: { displayName: "Airports", consumableObjectTypes: [] } } })).status).toBe(200);
	const batch = await call("/templates", "POST", { graphTemplateRids: [rid, copyRid, "missing"] });
	expect(batch.status).toBe(200);
	expect(Object.keys(batch.data.graphTemplates)).toEqual([rid, copyRid]);
	expect(batch.data.graphTemplates[rid].subGraphs.root.displayName).toBe("Airports");
	expect(batch.data.graphTemplates[copyRid].subGraphs.root.displayName).toBe("Flights");
	expect((await call(`/template/metadata/${rid}`, "GET")).data.objectTypes).toEqual([]);
	expect((await call(`/template/${rid}`, "GET")).data.subGraphs.root.displayName).toBe("Airports");
	expect((await call(`/template/${copyRid}`, "GET")).data.subGraphs.root.displayName).toBe("Flights");
	expect((await call("/template/missing", "GET")).data).toBeNull();
	expect((await call("/template/metadata/missing", "GET")).data).toBeNull();
	expect((await call("/template/missing", "PUT", {})).status).toBe(404);
});

test("pointers resolve by subject and type, publish, mutate and revert with history", async () => {
	const first = await create("pointer first");
	const second = await create("pointer second");
	const objectRid = "ri.phonograph2-objects.main.object.flights.1";
	const created = await call("/pointer", "POST", { graphRid: first, subject: { objectRid }, name: "Flight", projectRid: parentFolderRid, publishMessage: "initial" });
	expect(created.status).toBe(200);
	const pointerRid = created.data.graphPointer.graphPointerRid;
	const published = await call(`/graph/${second}/publish`, "POST", { graphPointerRid: pointerRid, publishMessage: "next", subGraphMerges: {} });
	expect(published.status).toBe(200);
	expect(published.data.success.graphPointer.graphRid).toBe(second);
	const mutated = await call(`/graph/published/${second}`, "POST", { graphState: { marker: "published change" } });
	expect(mutated.status).toBe(200);
	expect(mutated.data.graph.graphState.marker).toBe("published change");
	const opened = await call(`/pointer/${pointerRid}/graph`, "GET");
	expect(opened.status).toBe(200);
	expect(opened.data.graph.graphState.marker).toBe("published change");
	const history = await call(`/pointer/${pointerRid}/history`, "GET");
	expect(history.status).toBe(200);
	expect(history.data.graphs.map((g: { graphRid: string }) => g.graphRid)).toEqual([second, first]);
	expect(history.data.graphs[0].changelog).toBe("next");
	const reverted = await call(`/graph/${first}/revert`, "PUT", { graphPointerRid: pointerRid, revertMessage: "back" });
	expect(reverted.status).toBe(200);
	expect(reverted.data.graphPointer.graphRid).toBe(first);
	const updated = await call(`/pointer/${pointerRid}`, "PUT", { name: "Renamed flight" });
	expect(updated.status).toBe(200);
	const single = await call(`/pointer/${pointerRid}`, "GET");
	expect(single.status).toBe(200);
	expect(single.data.name).toBe("Renamed flight");
	expect(single.data.graphRid).toBe(first);
	const subject = await call(`/pointer/${parentFolderRid}/subject/${objectRid}`, "GET");
	expect(subject.status).toBe(200);
	expect(subject.data.graphPointerRid).toBe(pointerRid);
	const byObject = await call(`/pointer/object/${objectRid}`, "GET");
	expect(byObject.status).toBe(200);
	expect(byObject.data.graphPointers.map((p: { graphPointerRid: string }) => p.graphPointerRid)).toEqual([pointerRid]);
	const byType = await call("/pointer/object-type/ri.ontology.main.object-type.flights", "GET");
	expect(byType.status).toBe(200);
	expect(byType.data.graphPointers.map((p: { graphPointerRid: string }) => p.graphPointerRid)).toContain(pointerRid);
	expect((await call("/pointer/object-type/ri.ontology.main.object-type.airports", "GET")).data.graphPointers).toEqual([]);
	const batch = await call("/pointers", "POST", { graphPointerRids: [pointerRid, "missing"] });
	expect(batch.status).toBe(200);
	expect(Object.keys(batch.data.graphPointers)).toEqual([pointerRid]);
	expect(batch.data.graphPointers[pointerRid].name).toBe("Renamed flight");
});

test("an older version is returned with the history and current metadata", async () => {
	const rid = await create("history graph");
	await call(`/graph/${rid}/enableVersioning`, "POST", { changelog: "first", autosaveConfig: { delay: 30, maximumCount: 5 } });
	await call(`/graph/${rid}`, "PUT", { ...input("", "autosaved"), isAutosave: true });
	await call(`/graph/${rid}`, "PUT", { ...input("", "second"), branchedFrom: "ri.opus.main.graph.origin" });
	for (const path of [`/graph/${rid}/1`, `/graph/${rid}/1/autosave/1`]) {
		const { graph } = (await call(path, "GET")).data;
		expect(graph.versionHistory).toHaveLength(2);
		expect(graph.autosaveHistory).toHaveLength(1);
		expect(graph.autosaveConfig).toEqual({ delay: 30, maximumCount: 5 });
		expect(graph.metadata.branchedFrom).toBe("ri.opus.main.graph.origin");
	}
});

test("a missing pointer reads as null and a published graph duplicates by its pointer", async () => {
	expect((await call("/pointer/missing", "GET")).data).toBeNull();
	expect((await call("/pointer/missing/graph", "GET")).data).toBeNull();
	const rid = await create("pointer source");
	const { graphPointer } = (
		await call("/pointer", "POST", { graphRid: rid, projectRid: parentFolderRid, name: "Pointer source", subject: { objectRid: `ri.phonograph2-objects.main.object.${crypto.randomUUID()}` } })
	).data;
	const copied = await call(`/graph/${graphPointer.graphPointerRid}/duplicate`, "POST", { ...input("pointer copy", "copied"), branchedFrom: rid, branchedFromGraphPointer: graphPointer.graphPointerRid });
	expect(copied.status).toBe(200);
	const { graph } = (await call(`/graph/${copied.data.graphRid}`, "GET")).data;
	expect(graph.graphState.marker).toBe("copied");
	expect(graph.metadata).toMatchObject({ branchedFrom: rid, branchedFromGraphPointer: graphPointer.graphPointerRid, publishedStatus: { type: "draft" } });
	await call(`/graph/${copied.data.graphRid}`, "PUT", input("", "detached"));
	const detached = (await call(`/graph/${copied.data.graphRid}/metadata`, "GET")).data.graphMetadata;
	expect(detached.branchedFrom).toBeUndefined();
	expect(detached.branchedFromGraphPointer).toBeUndefined();
});

test("publishing over a newer published graph asks which sub-graphs to keep", async () => {
	const sub = (displayName: string) => ({ displayName, components: {} });
	const state = (subGraphs: Record<string, unknown>) => ({ parentFolderRid, graphState: {}, subGraphs });
	const original = (await call("/graph", "POST", { name: "merge original", ...state({ a: sub("a"), b: sub("b"), c: sub("c") }) })).data.graphRid;
	const { graphPointerRid } = (
		await call("/pointer", "POST", { graphRid: original, projectRid: parentFolderRid, name: "Merge", subject: { objectRid: `ri.phonograph2-objects.main.object.${crypto.randomUUID()}` } })
	).data.graphPointer;
	const branch = async (name: string, subGraphs: Record<string, unknown>) =>
		(await call(`/graph/${graphPointerRid}/duplicate`, "POST", { name, ...state(subGraphs), branchedFrom: original, branchedFromGraphPointer: graphPointerRid })).data.graphRid;
	const first = await branch("merge first", { a: sub("a first"), b: sub("b first"), c: sub("c") });
	const second = await branch("merge second", { a: sub("a second"), b: sub("b"), c: sub("c second") });
	const publish = (rid: string, subGraphMerges: Record<string, string>) =>
		call(`/graph/${rid}/publish`, "POST", { graphPointerRid, publishMessage: "publish", subGraphMerges });
	expect((await publish(first, {})).data.type).toBe("success");
	expect((await publish(second, {})).data).toEqual({ type: "mergeRequired", mergeRequired: { subGraphsRequiringMerge: ["a"] } });
	expect((await call(`/pointer/${graphPointerRid}`, "GET")).data.graphRid).toBe(first);
	const merged = await publish(second, { a: "KEEP_PUBLISHED" });
	expect(merged.data).toMatchObject({ type: "success", success: { graphPointer: { graphRid: second } } });
	const { graph } = (await call(`/pointer/${graphPointerRid}/graph`, "GET")).data;
	const names = Object.fromEntries(Object.entries(graph.subGraphs as Record<string, { subGraph: { displayName: string } }>).map(([id, value]) => [id, value.subGraph.displayName]));
	expect(names).toEqual({ a: "a first", b: "b first", c: "c second" });
	expect(graph.metadata.branchedFrom).toBe(first);
});

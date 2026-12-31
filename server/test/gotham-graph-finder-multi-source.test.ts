import { expect, test } from "bun:test";
import type { LinkType, Obj, ObjectType } from "../../web/gotham/api";
import { artifactPayload, artifactRefs, finderPayload, searchGraphFinder } from "../../web/gotham/graph-finder";

const city: ObjectType = { apiName: "City", displayName: "City", primaryKey: "id", properties: {} };
const a: Obj = { __apiName: "City", __primaryKey: "a", __title: "Boston" };
const b: Obj = { __apiName: "City", __primaryKey: "b", __title: "Brighton" };
const link: LinkType = { apiName: "connectedTo", displayName: "Connected to", objectTypeApiName: "City", cardinality: "MANY" };
const artifact = { rid: "graph-1", name: "Boston network", type: "otgraph-otgraph" };
const item = { id: "graph-1", nodes: [{ type: "City", pk: "a" }, { type: "City", pk: "b" }], edges: [{ id: "City:a|City:b|connectedTo", from: "City:a", to: "City:b", label: "Connected to" }] };
const api = {
	objectTypes: async () => [city],
	objects: async (query: string) => query ? [{ obj: a, type: city }] : [{ obj: a, type: city }, { obj: b, type: city }],
	artifacts: async () => [artifact],
	artifact: async () => item,
	collections: async () => [{ kind: "graphs", items: [{ ...item, title: artifact.name, createdAt: "", updatedAt: "" }] }],
	getObject: async (_type: string, pk: string) => pk === "a" ? a : b,
	links: async () => [link],
	linked: async (_type: string, pk: string) => pk === "a" ? [b] : [],
};

test("artifact refs accept linked dossier, graph, map, board and document references without duplicates", () => {
	expect(artifactRefs({ object: "City/a", objects: ["City/a", "City/b"], nodes: [{ type: "City", pk: "a" }], cards: [{ type: "City", pk: "c" }], droppedLayer: { members: [{ type: "City", pk: "d" }] }, annotations: [{ links: [{ type: "City", pk: "e" }] }], source: "City/f" })).toEqual("afbcde".split("").map((pk) => ({ type: "City", pk })));
});

test("finder combines saved artifacts, objects and real ontology link instances and deduplicates imported graph content", async () => {
	const results = await searchGraphFinder("Boston", api);
	expect(results.map((hit) => hit.kind)).toEqual(["object", "artifact", "link"]);
	expect(results.map((hit) => hit.typeLabel)).toEqual(["City", "Graph", "City → City · Link"]);
	const payload = finderPayload(results);
	expect(payload.objects).toEqual([a, b]);
	expect(payload.links).toEqual([{ id: "City:a|City:b|connectedTo", from: "City:a", to: "City:b", label: "Connected to" }]);
	const connected = await searchGraphFinder("Connected", api);
	expect(connected.filter((hit) => hit.kind === "link")).toHaveLength(1);
	expect(connected.filter((hit) => hit.kind === "link type").map((hit) => hit.typeLabel)).toEqual(["City → City · Link type"]);
});

test("publishes usable artifact and object hits before a slow link crawl completes", async () => {
	let release: () => void = () => {};
	const pending = new Promise<Obj[]>((resolve) => { release = () => resolve([b]); });
	let partial: string[] = [];
	const result = searchGraphFinder("Boston", { ...api, linked: async () => pending }, undefined, (hits) => { partial = hits.map((hit) => hit.kind); });
	await new Promise((resolve) => setTimeout(resolve, 10));
	expect(partial).toEqual(["object", "artifact"]);
	release();
	expect((await result).map((hit) => hit.kind)).toEqual(["object", "artifact", "link"]);
});

test("object hits can be staged and imported while saved artifact objects are still loading", async () => {
	let release: (obj: Obj) => void = () => {};
	const held = new Promise<Obj>((resolve) => { release = resolve; });
	let started: () => void = () => {};
	const hydrating = new Promise<void>((resolve) => { started = resolve; });
	let partial: Parameters<typeof finderPayload>[0] = [];
	const search = searchGraphFinder("Boston", { ...api, getObject: async () => { started(); return held; } }, undefined, (hits) => { partial = hits; });
	try {
		await hydrating;
		expect(partial.map((hit) => hit.kind)).toEqual(["object"]);
		expect(finderPayload(partial)).toEqual({ objects: [a], links: [] });
	} finally {
		release(b);
		await search;
	}
	expect(partial.map((hit) => hit.kind)).toEqual(["object", "artifact"]);
});

test("link type metadata remains searchable when there are no source instances", async () => {
	const found = await searchGraphFinder("Connected", { ...api, objects: async () => [], artifacts: async () => [], collections: async () => [] });
	expect(found.map((hit) => [hit.kind, hit.label])).toEqual([["link type", "Connected to"]]);
	expect(finderPayload(found)).toEqual({ objects: [], links: [] });
});

test("link crawl bounds concurrent requests without dropping later results", async () => {
	const links = Array.from({ length: 9 }, (_, i): LinkType => ({ ...link, apiName: `link${i}`, displayName: `Connected ${i}` }));
	let pending = 0;
	let peak = 0;
	const found = await searchGraphFinder("Connected", { ...api, objects: async () => [{ obj: a, type: city }], links: async () => links, linked: async (_type, _pk, _link) => {
		pending++;
		peak = Math.max(peak, pending);
		await new Promise((resolve) => setTimeout(resolve, 2));
		pending--;
		return [b];
	} });
	expect(peak).toBe(6);
	expect(found.filter((hit) => hit.kind === "link")).toHaveLength(9);
});

test("one broken link endpoint does not hide another linked relation", async () => {
	const other: LinkType = { apiName: "unavailable", displayName: "Unavailable", objectTypeApiName: "City", cardinality: "MANY" };
	const found = await searchGraphFinder("Boston", { ...api, links: async () => [other, link], linked: async (_type, pk, name) => name === "unavailable" ? Promise.reject(new Error("503")) : pk === "a" ? [b] : [] });
	expect(found.filter((hit) => hit.kind === "link")).toHaveLength(1);
});

test("aborting a pending artifact hydration stops the search without publishing stale hits", async () => {
	const abort = new AbortController();
	let received: AbortSignal | undefined;
	let resolve: (obj: Obj) => void = () => {};
	const held = new Promise<Obj>((done) => { resolve = done; });
	let reports = 0;
	const search = searchGraphFinder("Boston", { ...api, getObject: async (_type, _pk, signal) => { received = signal; return held; } }, abort.signal, () => { reports++; });
	await new Promise((done) => setTimeout(done, 5));
	abort.abort();
	await expect(search).rejects.toThrow();
	expect(received).toBe(abort.signal);
	expect(reports).toBe(1);
	resolve(a);
	await Promise.resolve();
	expect(reports).toBe(1);
});

test("artifact results survive an unavailable ontology object search", async () => {
	const results = await searchGraphFinder("Boston", { ...api, objects: async () => { throw new Error("object search unavailable"); }, artifacts: async () => [artifact] });
	expect(results.map((hit) => hit.kind)).toEqual(["artifact"]);
	expect(results[0].kind === "artifact" ? finderPayload([results[0]]).objects : []).toEqual([a, b]);
});

test("broken unrelated artifacts do not hide matching objects or links", async () => {
	const results = await searchGraphFinder("Boston", { ...api, artifact: async () => { throw new Error("not found"); }, collections: async () => [] });
	expect(results.map((hit) => hit.kind)).toEqual(["object", "link"]);
});

test("imports only resolvable references and edges between resolved endpoints", async () => {
	const payload = await artifactPayload({ nodes: [{ type: "City", pk: "a" }, { type: "City", pk: "missing" }], edges: [{ from: "City:a", to: "City:missing" }, { from: "City:a", to: "City:a", label: "Loop" }] }, async (_type, pk) => pk === "missing" ? Promise.reject(new Error("gone")) : a);
	expect(payload).toEqual({ objects: [a], links: [{ id: "City:a|City:a|Loop", from: "City:a", to: "City:a", label: "Loop" }] });
});

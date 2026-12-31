import { expect, test } from "bun:test";
import type { Service } from "../router";
import { identifierName, mergeQuiverStates } from "../services/quiver-merge";

const { default: quiver } = await import(
	`../services/quiver.ts?test=${crypto.randomUUID()}`
);

const call = async (path: string, payload?: unknown, method = "POST") => {
	const url = new URL(`http://localhost:5580${path}`);
	const response = await (quiver as Service).handle({
		req: new Request(url, { method }),
		url,
		path,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return response.json();
};

const chart = (id: string, property: string) => ({
	id,
	configuration: { plot: { property } },
	children: {},
});

const analysis = (
	charts: Record<string, string>,
	locations: Record<string, { x: number; y: number }>,
	identifiers: Record<string, string>,
	extra: Record<string, unknown> = {},
) =>
	JSON.stringify({
		counters: { parameterCount: Object.keys(identifiers).length },
		workspace: { isSaved: true },
		stateHistory: { isSavedState: true },
		appEntityStore: {
			globalState: {
				counters: { globalIdentifierCount: Object.keys(identifiers).length },
			},
			appEntity: {
				rootEntityId: "root",
				serializedMap: {
					root: {
						id: "root",
						configuration: { graphEntity: { v3: { nodeLocations: locations } } },
						children: { identifierMap: { map: identifiers, type: "map" } },
					},
					...Object.fromEntries(
						Object.entries(charts).map(([id, property]) => [
							id,
							chart(id, property),
						]),
					),
				},
			},
		},
		...extra,
	});

const base = analysis({ set: "orders" }, { set: { x: 175, y: 40 } }, { A: "set" });
const withBar = analysis(
	{ set: "orders", bar: "status" },
	{ set: { x: 175, y: 40 }, bar: { x: 675, y: 40 } },
	{ A: "set", B: "bar" },
);
const withLine = analysis(
	{ set: "orders", line: "ordered_at" },
	{ set: { x: 175, y: 40 }, line: { x: 675, y: 40 } },
	{ A: "set", B: "line" },
);

const entitiesOf = (value: string) =>
	JSON.parse(value).appEntityStore.appEntity.serializedMap;

test("identifier names follow the client's spreadsheet-style sequence", () => {
	expect([0, 1, 25, 26, 27, 701, 702].map(identifierName)).toEqual([
		"A",
		"B",
		"Z",
		"AA",
		"AB",
		"ZZ",
		"AAA",
	]);
});

test("concurrent chart additions keep both charts with distinct identifiers and positions", () => {
	const merged = JSON.parse(mergeQuiverStates(base, withBar, withLine));
	const map = merged.appEntityStore.appEntity.serializedMap;
	expect(Object.keys(map).sort()).toEqual(["bar", "line", "root", "set"]);
	expect(map.root.children.identifierMap.map).toEqual({
		A: "set",
		B: "line",
		C: "bar",
	});
	expect(merged.appEntityStore.globalState.counters.globalIdentifierCount).toBe(3);
	expect(merged.counters.parameterCount).toBe(3);
	const locations = map.root.configuration.graphEntity.v3.nodeLocations;
	expect(locations.line).toEqual({ x: 675, y: 40 });
	expect(locations.bar).toEqual({ x: 675, y: 200 });
});

test("one side's deletion and the other side's edit both survive", () => {
	const head = analysis({}, {}, {});
	const incoming = analysis(
		{ set: "customers" },
		{ set: { x: 175, y: 40 } },
		{ A: "set" },
	);
	const merged = entitiesOf(mergeQuiverStates(base, head, incoming));
	expect(merged.set.configuration.plot.property).toBe("customers");
	const removed = entitiesOf(
		mergeQuiverStates(
			withBar,
			analysis({ set: "orders" }, { set: { x: 175, y: 40 } }, { A: "set" }),
			analysis(
				{ set: "orders", bar: "status", line: "ordered_at" },
				{ set: { x: 175, y: 40 }, bar: { x: 675, y: 40 }, line: { x: 9, y: 9 } },
				{ A: "set", B: "bar", C: "line" },
			),
		),
	);
	expect(Object.keys(removed).sort()).toEqual(["line", "root", "set"]);
});

test("same-field conflicts resolve to the incoming save", () => {
	const head = analysis(
		{ set: "customers" },
		{ set: { x: 175, y: 40 } },
		{ A: "set" },
	);
	const incoming = analysis(
		{ set: "products" },
		{ set: { x: 175, y: 40 } },
		{ A: "set" },
	);
	expect(
		entitiesOf(mergeQuiverStates(base, head, incoming)).set.configuration.plot
			.property,
	).toBe("products");
});

test("stale analysis saves merge with the latest revision instead of overwriting it", async () => {
	const created = await call("/quiver/api/analysis/v1/create", { value: base });
	const rid = created.rid;
	const draftA = await call("/quiver/api/state/v1", {
		analysisRid: rid,
		prevKey: created.stateId,
		value: withBar,
	});
	const draftB = await call("/quiver/api/state/v1", {
		analysisRid: rid,
		prevKey: created.stateId,
		value: withLine,
	});
	const savedA = await call(`/quiver/api/analysis/v1/update/${rid}`, {
		value: withBar,
		prevStateId: draftA.id,
	});
	const afterA = await call(`/quiver/api/analysis/v1/getTranslatedAnalysis/${rid}`, {});
	expect(afterA.stateValue.id).toBe(savedA.stateId);
	expect(afterA.stateValue.value).toBe(withBar);
	const savedB = await call(`/quiver/api/analysis/v1/update/${rid}`, {
		value: withLine,
		prevStateId: draftB.id,
	});
	const latest = await call(`/quiver/api/analysis/v1/getTranslatedAnalysis/${rid}`, {});
	expect(latest.stateValue.id).not.toBe(savedB.stateId);
	expect(latest.stateValue.prevKey).toBe(savedB.stateId);
	expect(Object.keys(entitiesOf(latest.stateValue.value)).sort()).toEqual([
		"bar",
		"line",
		"root",
		"set",
	]);
	const asSaved = await call(`/quiver/api/state/v1/${savedB.stateId}`, undefined, "GET");
	expect(asSaved.value).toBe(withLine);
	const history = await call(`/quiver/api/analysis/v1/analysisHistory/${rid}`, {
		size: 1,
	});
	expect(history.history[0].stateKey).toBe(latest.stateValue.id);
	expect(history.history[0].version).toBe(4);
	const sequential = await call(`/quiver/api/analysis/v1/update/${rid}`, {
		value: latest.stateValue.value,
		prevStateId: latest.stateValue.id,
	});
	const after = await call(`/quiver/api/analysis/v1/getTranslatedAnalysis/${rid}`, {});
	expect(after.stateValue.id).toBe(sequential.stateId);
});

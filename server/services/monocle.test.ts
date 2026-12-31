import { expect, setSystemTime, test } from "bun:test";
import { kvGet } from "../db";
import { registerExtraSeed } from "../lib/seed-extra";
import { byRid } from "../lib/store";

registerExtraSeed();
const { default: service } = await import("./monocle");
const { default: history } = await import("./dataset-history");
const request = async (path: string, method = "GET", value: unknown = {}) => {
	const url = new URL(`http://localhost/monocle/api${path}`);
	return (path.startsWith("/transaction/history") ? history : service).handle({
		path: url.pathname,
		method,
		url,
		req: new Request(url),
		body: async () => value,
	});
};

test("settings round trip in the wrapper the client reads", async () => {
	await request("/settings", "PUT", {
		settings: { version: "V1", darkMode: true },
	});
	expect(await (await request("/settings")).json()).toEqual({
		settings: { version: "V1", darkMode: true },
	});
});

test("save and reopen graph without dropping layout or branch configuration", async () => {
	const graph = {
		graphNodes: { "ri.foundry.main.dataset.orders": { x: 24, y: 18 } },
		datasetBranchConfiguration: { branch: "master", fallbackBranches: [] },
		textNodes: [],
	};
	const payload = {
		name: "Orders lineage",
		parentFolder: "ri.compass.main.folder.proj-demo",
		graph,
	};
	const saved = await (await request("/graph/v3", "POST", payload))?.json();
	expect(saved.graphType).toBe("COMPASS");
	expect(byRid(saved.rid)?.parent).toBe(payload.parentFolder);
	expect(await (await request(`/graph/v3/${saved.rid}`)).json()).toEqual(
		saved,
	);
	expect((await (await request(`/graph/v3/${saved.rid}`)).json()).graph).toEqual(
		graph,
	);
	expect((await request("/graph/v3", "POST", payload))?.status).toBe(409);
	const updated = await (
		await request("/graph/v3", "POST", {
			...payload,
			rid: saved.rid,
			oldVersion: saved.version,
			parentFolder: undefined,
			graph: { ...graph, textNodes: [{ text: "Checked" }] },
		})
	)?.json();
	expect(updated.rid).toBe(saved.rid);
	expect(updated.version).not.toBe(saved.version);
	expect(
		(
			await request("/graph/v3", "POST", {
				...payload,
				rid: saved.rid,
				version: saved.version,
			})
		)?.status,
	).toBe(409);
});

test("history contains the seeded committed transaction and respects job filters", async () => {
	const payload = {
		rid: "ri.foundry.main.dataset.orders",
		branch: "master",
		pageSize: 3,
	};
	const result = await (
		await request("/transaction/history", "POST", payload)
	)?.json();
	expect(
		result.history[0].dataChange.securedTransaction.transaction.status,
	).toBe("COMMITTED");
	expect(result.history[0].dataChange.securedTransaction.rid).toBe(
		"ri.foundry-catalog.main.transaction.orders-1",
	);
	expect(
		await (await request("/transaction/history/job", "POST", payload))?.json(),
	).toEqual({ history: [], pageToken: null });
});

test("table code is served for known datasets only", async () => {
	expect(
		await (
			await request("/table/code2", "POST", {
				tableId: "ri.foundry.main.dataset.orders",
			})
		)?.json(),
	).toEqual({ type: "uploaded", uploaded: {} });
	expect((await request("/graph/v3/missing"))?.status).toBe(404);
});

test("preview returns typed dataset rows for the selected transaction", async () => {
	const { default: preview } = await import("./monocle-preview");
	const url = new URL(
		"http://localhost/contour/api/dataset-preview/v2/ri.foundry.main.dataset.orders/branches/master/async?endTransactionRid=ri.foundry-catalog.main.transaction.orders-1",
	);
	const response = preview.handle({
		path: url.pathname,
		method: "GET",
		url,
		req: new Request(url),
		body: async () => ({}),
	});
	const result = await response?.json();
	expect(result.type).toBe("success");
	expect(result.success.rows).toHaveLength(24);
	expect(result.success.rows[0]).toEqual([
		1,
		1,
		3,
		1,
		129,
		"2026-10-02T08:15:00Z",
		"delivered",
	]);
	expect(
		result.success.foundryFields.map((field: { name: string }) => field.name),
	).toEqual([
		"order_id",
		"customer_id",
		"product_id",
		"quantity",
		"unit_price",
		"ordered_at",
		"status",
	]);
	url.searchParams.set("endTransactionRid", "missing");
	expect(
		preview.handle({
			path: url.pathname,
			method: "GET",
			url,
			req: new Request(url),
			body: async () => ({}),
		})?.status,
	).toBe(404);
});

test("batch build reports keep request ordering, filters and nested job outputs", async () => {
	const { default: jobTracker } = await import("./job-tracker");
	const url = new URL("http://localhost/job-tracker/api/builds/bulk");
	const result = await (
		await jobTracker.handle({
			path: url.pathname,
			url,
			method: "POST",
			req: new Request(url),
			body: async () => [
				{
					buildFilter: { jobDatasetRids: ["ri.foundry.main.dataset.orders"] },
					limit: 1,
				},
				{
					buildFilter: {
						jobDatasetRids: ["ri.foundry.main.dataset.orders"],
						buildStatuses: ["RUNNING"],
					},
					limit: 1,
				},
			],
		})
	)?.json();
	expect(result).toHaveLength(2);
	expect(result[0].buildDetails).toHaveLength(1);
	expect(result[0].buildDetails[0].jobs[0].outputDatasets[0].datasetRid).toBe(
		"ri.foundry.main.dataset.orders",
	);
	expect(result[1].buildDetails).toEqual([]);
});

test("schema fallback and hierarchy return the maps Monocle reads", async () => {
	const result = await (
		await request("/graphql", "POST", {
			query:
				"query q { ret: schemas(ridAndBranches: $datasets) { rid branch schema } }",
			variables: {
				datasets: [{ rid: "ri.foundry.main.dataset.orders", branch: "master" }],
			},
		})
	)?.json();
	expect(result.data.ret[0].schema.fieldSchemaList).toHaveLength(7);
	expect(
		await (
			await request("/links/hierarchyV3", "POST", {
				resourceIdentifiers: ["ri.foundry.main.dataset.orders"],
			})
		)?.json(),
	).toEqual({
		ancestors: { "ri.foundry.main.dataset.orders": 0 },
		descendants: { "ri.foundry.main.dataset.orders": 0 },
	});
});

test("code transforms with unregistered datasets add no links", async () => {
	const result = await (
		await request("/links/graphV3", "POST", {
			resourceIdentifiers: ["ri.foundry.main.dataset.flights", "missing"],
		})
	)?.json();
	expect(result).toEqual({
		nodes: [
			{ resourceIdentifier: "ri.foundry.main.dataset.flights", links: [] },
		],
	});
});

test("transform code inputs and outputs register dependencies", async () => {
	const { branches, now, resources } = await import("../lib/store");
	const clean = "ri.foundry.main.dataset.flights_clean";
	const ts = now();
	if (!byRid(clean)) {
		resources.push({
			rid: clean,
			name: "flights_clean",
			type: "dataset",
			parent: byRid("ri.foundry.main.dataset.flights")?.parent ?? null,
			createdBy: "test",
			createdAt: ts,
			updatedAt: ts,
		});
		branches.push({
			id: "master",
			rid: "ri.foundry-catalog.main.branch.flights_clean-master",
			datasetRid: clean,
			parentBranchId: null,
			createdAt: ts,
		});
	}
	const flights = "ri.foundry.main.dataset.flights";
	const result = await (
		await request("/links/graphV3", "POST", {
			resourceIdentifiers: [flights, clean],
		})
	)?.json();
	expect(result.nodes[0].links).toEqual([
		{
			type: "datasetLink",
			datasetLink: { resourceIdentifier: clean, linkDirection: "OUTGOING" },
		},
	]);
	expect(result.nodes[1].links).toEqual([
		{
			type: "datasetLink",
			datasetLink: { resourceIdentifier: flights, linkDirection: "INCOMING" },
		},
	]);
});

test("pipeline targets register dependencies across transforms and joins", async () => {
	const { default: eddie } = await import("./eddie");
	const { branches, now, resources } = await import("../lib/store");
	const output = "ri.foundry.main.dataset.lineage_out";
	const ts = now();
	if (!byRid(output)) {
		resources.push({
			rid: output,
			name: "lineage_out",
			type: "dataset",
			parent: null,
			createdBy: "test",
			createdAt: ts,
			updatedAt: ts,
		});
		branches.push({
			id: "master",
			rid: "ri.foundry-catalog.main.branch.lineage_out-master",
			datasetRid: output,
			parentBranchId: null,
			createdAt: ts,
		});
	}
	const call = async (path: string, payload = {}) => {
		const url = new URL(`http://localhost/eddie/api${path}`);
		return (
			await eddie.handle({
				req: new Request(url, { method: "POST" }),
				url,
				path: url.pathname,
				method: "POST",
				body: async () => payload,
			})
		)?.json();
	};
	const created = await call("/pipelines-v2/create-with-initial-display", {
		createRequest: { name: "Lineage pipeline", parentFolder: "project" },
	});
	await call(
		`/pipelines-v2/${created.pipeline.rid}/sandboxes/${created.initialSandbox.id}/push`,
		{
			message: "graph",
			snapshot: {
				transforms: [
					{
						id: "joined",
						type: "join",
						left: "ri.foundry.main.dataset.orders",
						right: "step",
						on: [["customer_id", "customer_id"]],
					},
					{
						id: "step",
						type: "select",
						input: "ri.foundry.main.dataset.customers",
						columns: ["customer_id"],
					},
				],
				targets: [{ datasetRid: output, input: "joined" }],
			},
		},
	);
	const orders = "ri.foundry.main.dataset.orders";
	const customers = "ri.foundry.main.dataset.customers";
	const hierarchy = await (
		await request("/links/hierarchyV3", "POST", {
			resourceIdentifiers: [output],
			excludeDownstream: false,
		})
	)?.json();
	expect(hierarchy.ancestors).toEqual({
		[output]: 0,
		[orders]: 1,
		[customers]: 1,
	});
	expect(hierarchy.descendants).toEqual({ [output]: 0 });
	const downstream = await (
		await request("/links/hierarchyV3", "POST", {
			resourceIdentifiers: [orders],
		})
	)?.json();
	expect(downstream.descendants).toEqual({ [orders]: 0, [output]: 1 });
	const links = await (
		await request("/links/graphV3", "POST", { resourceIdentifiers: [output] })
	)?.json();
	expect(links.nodes[0].links).toEqual([
		{
			type: "datasetLink",
			datasetLink: { resourceIdentifier: orders, linkDirection: "INCOMING" },
		},
		{
			type: "datasetLink",
			datasetLink: { resourceIdentifier: customers, linkDirection: "INCOMING" },
		},
	]);
	const ancestors = await (
		await request("/links/intersectionV3", "POST", {
			resourceIdentifiers: [output],
			type: "ANCESTORS",
		})
	)?.json();
	expect(ancestors.sort()).toEqual([customers, orders, output].sort());
	const between = await (
		await request("/links/intersectionV3", "POST", {
			resourceIdentifiers: [orders, output],
			type: "BETWEEN",
		})
	)?.json();
	expect(between.sort()).toEqual([orders, output].sort());
	const descendants = await (
		await request("/links/intersectionV3", "POST", {
			resourceIdentifiers: [customers],
			type: "DESCENDANTS",
		})
	)?.json();
	expect(descendants.sort()).toEqual([customers, output].sort());
	expect(
		await (
			await request("/links/intersectionV3", "POST", {
				resourceIdentifiers: [customers, orders],
				type: "BETWEEN",
			})
		)?.json(),
	).toEqual([]);
});

test("dataset cache lookups answer for known datasets and branches", async () => {
	const url = new URL(
		"http://localhost/monocle/api/datasets/exist?rids=ri.foundry.main.dataset.orders,missing",
	);
	const result = await (
		await service.handle({
			path: url.pathname,
			method: "POST",
			url,
			req: new Request(url),
			body: async () => ({ branch: "master", fallbackBranches: [] }),
		})
	)?.json();
	expect(result).toEqual({
		"ri.foundry.main.dataset.orders": true,
		missing: false,
	});
	expect(
		await (
			await request("/datasets/for/branches", "POST", {
				datasets: ["ri.foundry.main.dataset.orders"],
			})
		)?.json(),
	).toEqual({ branches: ["master"] });
	expect(
		await (
			await request("/datasets/ri.foundry.main.dataset.orders/exists", "POST")
		)?.json(),
	).toBe(true);
});

test("quick shares expire after a week and stay out of the folder tree", async () => {
	const graph = {
		graphNodes: { "ri.foundry.main.dataset.orders": { x: 1, y: 2 } },
		datasetBranchConfiguration: { branch: "master", fallbackBranches: [] },
		textNodes: [],
	};
	const before = Date.now();
	const shared = await (
		await request("/graph/v3/quick-save", "POST", graph)
	)?.json();
	expect(shared.graphType).toBe("QUICK_SHARE");
	expect(shared.expiresAt).toBeUndefined();
	expect(byRid(shared.rid)).toBeUndefined();
	const stored = (await kvGet<{ graphs: Record<string, { expiresAt?: number }> }>(
		"monocle",
		"state",
	))?.graphs[shared.rid];
	expect(stored?.expiresAt).toBeGreaterThanOrEqual(
		before + 7 * 24 * 60 * 60 * 1000,
	);
	expect((await request(`/graph/v3/${shared.rid}`))?.status).toBe(200);
	const second = await (
		await request("/graph/v3/quick-save", "POST", graph)
	)?.json();
	expect(second.rid).not.toBe(shared.rid);

	setSystemTime(new Date(before + 8 * 24 * 60 * 60 * 1000));
	expect((await request(`/graph/v3/${shared.rid}`))?.status).toBe(404);
	expect(
		(await kvGet<{ graphs: Record<string, unknown> }>("monocle", "state"))
			?.graphs[shared.rid],
	).toBeUndefined();
	setSystemTime();
});

test("monitored items dedupe by build, assign ids and remove by id", async () => {
	const build = {
		type: "build",
		build: {
			itemType: "BUILD",
			buildRid: "ri.foundry.main.build.b1",
			groupIdentifier: "g",
		},
	};
	const check = {
		type: "check",
		check: {
			itemType: "CHECK",
			checkRid: "c1",
			repoRid: "ri.stemma.main.repository.r",
		},
	};
	await request("/settings/monitored-items", "POST", { items: [build, check] });
	await request("/settings/monitored-items", "POST", { items: [build] });
	const listed = (await (await request("/settings/monitored-items")).json())
		.items;
	expect(listed).toHaveLength(2);
	expect(listed[0].build.id).toBeString();
	expect(listed[1].check.id).toBeString();
	await request("/settings/monitored-items", "DELETE", {
		ids: [listed[0].build.id],
	});
	const rest = (await (await request("/settings/monitored-items")).json())
		.items;
	expect(rest.map((item: { type: string }) => item.type)).toEqual(["check"]);
	await request("/settings/monitored-items", "DELETE", {
		ids: [],
		removeAllStoredItems: true,
	});
	expect(
		(await (await request("/settings/monitored-items")).json()).items,
	).toEqual([]);
});

test("ontology link types appear as undirected links between object types", async () => {
	const { linkTypeDefs } = await import("../lib/store");
	linkTypeDefs.push({
		id: "tracked_assets-airport",
		rid: "ri.ontology.main.link-type.tracked_assets-airport",
		fromObjectType: "airports",
		fromKey: "code",
		toObjectType: "tracked_assets",
		toKey: "airport",
		cardinality: "ONE_TO_MANY",
		metadata: {},
	});
	const airports = "ri.ontology.main.object-type.airports";
	const assets = "ri.ontology.main.object-type.tracked_assets";
	const result = await (
		await request("/links/graphV3", "POST", {
			resourceIdentifiers: [
				airports,
				assets,
				"ri.ontology.main.object-type.nope",
			],
		})
	)?.json();
	expect(
		result.nodes.map(
			(node: { resourceIdentifier: string }) => node.resourceIdentifier,
		),
	).toEqual([airports, assets]);
	const linkId = "ri.ontology.main.link-type.tracked_assets-airport";
	expect(result.nodes[0].links).toContainEqual({
		type: "ontologyLinkV2",
		ontologyLinkV2: {
			objectTypeId: assets,
			linkDirection: "UNDIRECTED",
			linkId,
		},
	});
	expect(result.nodes[1].links).toContainEqual({
		type: "ontologyLinkV2",
		ontologyLinkV2: {
			objectTypeId: airports,
			linkDirection: "UNDIRECTED",
			linkId,
		},
	});
	const hierarchy = await (
		await request("/links/hierarchyV3", "POST", {
			resourceIdentifiers: [airports],
		})
	)?.json();
	expect(hierarchy.ancestors).toEqual({ [airports]: 0 });
});

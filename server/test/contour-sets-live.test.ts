import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { dispatch, loadServices } from "../router";
import { registerRestrictedView } from "../services/row-level-policy-service-api";

registerExtraSeed();
await loadServices();

const request = (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	return dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: data === undefined ? undefined : JSON.stringify(data),
		}),
		url,
		url.pathname,
	);
};
const call = async (path: string, method = "GET", data?: unknown) => {
	const response = await request(path, method, data);
	if (!response) throw new Error(path);
	return response;
};

test("set descriptions resolve datasets, tables, restricted views, node boards and segments", async () => {
	const dataset = "ri.foundry.main.dataset.orders";
	const initial = await (await call(`/sets/v2/datasets/${dataset}?branch=master`)).json();
	expect(initial).toEqual({ type: "initial", identifier: `${dataset}:master` });
	expect((await call("/sets/v2/datasets/missing")).status).toBe(404);
	const table = await (await call("/sets/v2/tables/ri.tables.main.table.orders?branch=master")).json();
	expect(table).toEqual(initial);
	expect((await call("/sets/v2/tables/ri.tables.main.table.missing")).status).toBe(404);

	const rvRid = `ri.gps.main.restricted-view.${crypto.randomUUID()}`;
	await registerRestrictedView(rvRid, { datasetRid: dataset, branchId: "master", name: "Orders Restricted View" });
	const rvInitial = await (await call(`/sets/v2/restrictedViews/${rvRid}`)).json();
	expect(rvInitial).toEqual({ type: "initial", identifier: `${rvRid}:master` });
	expect((await call("/sets/v2/restrictedViews/ri.gps.main.restricted-view.missing")).status).toBe(404);

	const identifiers = await (await call("/sets/v2/initial-resource-identifiers", "POST", initial)).json();
	expect(identifiers).toEqual([dataset]);
	const rvIdentifiers = await (await call("/sets/v2/initial-resource-identifiers", "POST", rvInitial)).json();
	expect(rvIdentifiers).toEqual([rvRid]);
	for (const [method, path] of [
		["GET", "/sets/v2/tables/ri.tables.main.table.orders/unrelated"],
		["GET", `/sets/v2/restrictedViews/${rvRid}/unrelated`],
		["POST", "/sets/v2/initial-resource-identifiers/unrelated"],
		["POST", "/sets/v2/child-set-description-for-segment-after-node/unrelated"],
	]) expect(await request(path, method, initial)).toBeUndefined();

	const ref = await (await call("/refs", "POST", { id: dataset, refName: "sets" })).json();
	const refRid = ref.id.rid;
	const nodeId = ref.head.id;

	const resolvedV1 = await (await call(`/sets/v2/refs/${refRid}/nodes/${nodeId}`, "POST", {})).json();
	expect(resolvedV1.columns.length).toBeGreaterThan(0);
	const resolvedV2 = await (await call(`/sets/v2/v2/refs/${refRid}/nodes/${nodeId}`, "POST", {})).json();
	expect(resolvedV2.columns.length).toBe(resolvedV1.columns.length);

	const renameBoard = { column: "status", newName: "order_status" };
	const inserted = await (await call(`/refs/${refRid}/nodes`, "POST", {
		boardType: "rename-column",
		boardState: { column: "status", newName: "stored_status" },
	})).json();
	const renameNodeId = inserted.ref.head.id;
	const childV1 = await (
		await call(`/sets/v2/refs/${refRid}/nodes/${renameNodeId}/child-set-description-for-board-state`, "POST", {
			boardState: renameBoard,
		})
	).json();
	expect(childV1.plan.root.rid).toBe(dataset);
	expect(childV1.columns.map((c: { name: string }) => c.name)).toContain("order_status");
	expect(childV1.columns.map((c: { name: string }) => c.name)).not.toContain("stored_status");
	const childV2 = await (
		await call(`/sets/v2/v2/refs/${refRid}/nodes/${renameNodeId}/child-set-description-for-board-state`, "POST", {
			boardState: renameBoard,
		})
	).json();
	expect(childV2.plan.root.rid).toBe(dataset);
	expect(childV2.columns.map((c: { name: string }) => c.name)).toContain("order_status");

	const nodeV1 = await (await call(`/sets/v2/refs/${refRid}/nodes/${renameNodeId}/resolve-set`, "POST", {})).json();
	expect(nodeV1.columns.length).toBeGreaterThan(0);
	expect(nodeV1.columns.map((c: { name: string }) => c.name)).toContain("stored_status");
	const nodeV2 = await (await call(`/sets/v2/v2/refs/${refRid}/nodes/${renameNodeId}/resolve-set`, "POST", {})).json();
	expect(nodeV2.columns.length).toBe(nodeV1.columns.length);
	expect(nodeV2.columns.map((c: { name: string }) => c.name)).toContain("stored_status");

	const set = await (await call(`/sets/v2/refs/${refRid}/nodes/${nodeId}/get-resolved-set`, "POST", { setDescription: initial })).json();
	expect(set.identifier).toBe(`${dataset}:master`);
	const rvSet = await (await call(`/sets/v2/v2/refs/${refRid}/nodes/${nodeId}/get-resolved-set`, "POST", { setDescription: rvInitial })).json();
	expect(rvSet.identifier).toBe(`${rvRid}:master`);
	expect(rvSet.columns.length).toBe(resolvedV1.columns.length);

	const afterSegment = await (
		await call("/sets/v2/child-set-description-for-segment-after-node", "POST", {
			refId: { rid: refRid },
			nodeId: { id: nodeId },
			segment: [{ boardType: "rename-column", boardState: renameBoard }],
		})
	).json();
	expect(afterSegment.columns.map((c: { name: string }) => c.name)).toContain("order_status");
	expect(afterSegment.columns.map((c: { name: string }) => c.name)).not.toContain("status");
	const chained = await (
		await call("/sets/v2/child-set-description-for-segment-after-node", "POST", {
			refId: { rid: refRid },
			nodeId: { id: nodeId },
			segment: [
				{ boardType: "rename-column", boardState: renameBoard },
				{ boardType: "rename-column", boardState: { column: "order_status", newName: "final_status" } },
			],
		})
	).json();
	expect(chained.columns.map((c: { name: string }) => c.name)).toContain("final_status");
	expect(chained.columns.map((c: { name: string }) => c.name)).not.toContain("order_status");
	expect((await call("/sets/v2/initial-resource-identifiers", "POST", { type: "initial", identifier: "missing:master" })).status).toBe(404);
	expect(
		(
			await call("/sets/v2/child-set-description-for-segment-after-node", "POST", {
				refId: { rid: "ri.contour.main.ref.missing" },
				nodeId: { id: nodeId },
				segment: [],
			})
		).status,
	).toBe(404);
	expect(
		(
			await call("/sets/v2/child-set-description-for-segment-after-node", "POST", {
				refId: { rid: refRid },
				nodeId: { id: "missing-node" },
				segment: [],
			})
		).status,
	).toBe(404);
	expect(
		(
			await call("/sets/v2/child-set-description-for-segment-after-node", "POST", {
				refId: { rid: refRid },
				nodeId: { id: nodeId },
				segment: "not-an-array",
			})
		).status,
	).toBe(400);
});

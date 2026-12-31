import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { getRef } from "../lib/contour-paths";
import { registerExtraSeed } from "../lib/seed-extra";
import { transactions } from "../lib/store";
import contour from "../services/contour";

registerExtraSeed();

const call = async (path: string, method = "GET", value?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const response = await contour.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
	expect(response).toBeInstanceOf(Response);
	return response as Response;
};

const data = async (path: string, value: unknown) => {
	const response = await call(path, "POST", value);
	expect(response.status).toBe(200);
	return response.json();
};

test("batch ref refresh persists only selected references and rejects mixed missing refs atomically", async () => {
	const first = await data("/refs", { id: "ri.foundry.main.dataset.orders" });
	const second = await data("/refs", { id: "ri.foundry.main.dataset.orders" });
	const firstStatus = `/datasets/refs/${first.id.rid}/nodes/${first.head.id}/are-source-datasets-outdated`;
	const secondStatus = `/datasets/refs/${second.id.rid}/nodes/${second.head.id}/are-source-datasets-outdated`;
	const refresh = "/datasets/batch/refs/update-outdated-datasets-for-ref-rids";
	expect(await data(firstStatus, {})).toEqual({ isUpdateable: false });
	expect(await data(secondStatus, {})).toEqual({ isUpdateable: false });
	const source = transactions.find((txn) => txn.datasetRid === "ri.foundry.main.dataset.orders" && txn.status === "COMMITTED");
	if (!source) throw new Error("missing committed source");
	const closedAt = source.closedAt;
	const firstVersion = getRef(first.id.rid)?.version.version;
	const secondVersion = getRef(second.id.rid)?.version.version;
	if (firstVersion === undefined || secondVersion === undefined) throw new Error("missing refs");
	try {
		source.closedAt = new Date(Date.now() + 60000).toISOString();
		expect((await data(firstStatus, {})).isUpdateable).toBe(true);
		expect((await data(secondStatus, {})).isUpdateable).toBe(true);
		expect((await call(refresh, "POST", { refRids: [first.id, { rid: "missing-ref" }] })).status).toBe(404);
		expect(getRef(first.id.rid)?.version.version).toBe(firstVersion);
		expect((await data(firstStatus, {})).isUpdateable).toBe(true);
		const updated = await data(refresh, { refRids: [first.id] });
		expect(updated).toHaveLength(1);
		expect(updated[0]).toMatchObject({ updated: true, updatedRef: { id: first.id, version: { version: firstVersion + 1 } } });
		expect(await data(firstStatus, {})).toEqual({ isUpdateable: false });
		expect((await data(secondStatus, {})).isUpdateable).toBe(true);
		expect(getRef(second.id.rid)?.version.version).toBe(secondVersion);
		const persisted = await kvGet<{ refs: Array<{ id: { rid: string }; version: { version: number } }>; sourceUpdates: Array<[string, string]> }>("contour", "state");
		expect(persisted?.refs.find((ref) => ref.id.rid === first.id.rid)?.version.version).toBe(firstVersion + 1);
		expect(persisted?.sourceUpdates.find(([key]) => key === `${first.id.rid}\n${first.head.id}`)?.[1]).toContain(source.closedAt);
		const both = await data(refresh, [first.id.rid, second.id.rid]);
		expect(both.map((entry: { updatedRef: { id: { rid: string } } }) => entry.updatedRef.id.rid)).toEqual([first.id.rid, second.id.rid]);
		expect(await data(secondStatus, {})).toEqual({ isUpdateable: false });
		for (const invalid of [null, {}, [null]]) expect((await call(refresh, "POST", invalid)).status).toBe(400);
	} finally {
		source.closedAt = closedAt;
	}
});

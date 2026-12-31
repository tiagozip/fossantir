import { expect, test } from "bun:test";
import { followPicture } from "../../examples/apps/cop/live";
import service from "../services/ontology-v2-objects";
import { ontologyV2ActionsService as actions } from "../services/ontology-v2-actions";

const call = async (owner: typeof service | typeof actions, path: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await owner.handle({ req: new Request(url, { method: "POST" }), url, path, method: "POST", body: async () => payload });
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, body: await response.json() };
};

test("cop shares moving assets across viewers and refreshes without interrupting tasking", async () => {
	const base = "/api/v2/ontologies/fossantir";
	const id = `LIVE-${crypto.randomUUID()}`;
	const load = async () => (await call(service, `${base}/objects/tracked_assets/search`, {
		where: { type: "eq", field: "asset_id", value: id },
	})).body.data;
	const viewer = { assets: await load() };
	expect(viewer.assets).toEqual([]);
	const created = await call(actions, `${base}/actions/create-tracked_assets/apply`, {
		parameters: { asset_id: id, name: "Patrol", kind: "Vehicle", status: "Operational", airport: "JFK", lat: 40, lon: -73 },
	});
	expect(created.status).toBe(200);
	const picture = await load();
	expect(picture[0].lat).toBe(40);
	const moved = await call(actions, `${base}/actions/modify-tracked_assets/apply`, {
		parameters: { objectRid: id, lat: 41, lon: -72, status: "Tasked" },
	});
	expect(moved.status).toBe(200);
	viewer.assets = await load();
	expect(viewer.assets[0]).toMatchObject({ asset_id: id, lat: 41, lon: -72, status: "Tasked" });
	const removed = await call(actions, `${base}/actions/delete-tracked_assets/apply`, { parameters: { objectRid: id } });
	expect(removed.status).toBe(200);
	expect(await load()).toEqual([]);
});

test("live picture skips refreshes during local edits and resumes afterwards", async () => {
	let loads = 0;
	let busy = false;
	const stop = followPicture(async () => { loads++; }, () => busy, () => { throw new Error("unexpected refresh failure"); }, 15);
	try {
		await Bun.sleep(40);
		expect(loads).toBeGreaterThan(0);
		busy = true;
		await Bun.sleep(40);
		const paused = loads;
		await Bun.sleep(40);
		expect(loads).toBe(paused);
		busy = false;
		await Bun.sleep(40);
		expect(loads).toBeGreaterThan(paused);
	} finally {
		stop();
	}
});

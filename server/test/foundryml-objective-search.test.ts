import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createObjective, createSubmission, saveObjectiveEngine } from "../lib/objectives";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const path = "/foundry-ml/api/objectives/search/linked-models";
const call = async (modelRids: string[]) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ modelRids }) }), url, path);
	if (!response) throw new Error("linked model search did not handle the request");
	expect(response.status).toBe(200);
	return (await response.json()).submissions as Array<{ rid: string; modelRid: string; objectiveRid: string }>;
};

test("linked model search filters submissions from different objectives and excludes archived records", async () => {
	const a = createObjective({ name: "linked models a", parentRid: "ri.compass.main.folder.root" });
	const b = createObjective({ name: "linked models b", parentRid: "ri.compass.main.folder.root" });
	const modelA = `model-a-${crypto.randomUUID()}`;
	const modelB = `model-b-${crypto.randomUUID()}`;
	const first = createSubmission(a.rid, { modelRid: modelA, modelVersionRid: "v1" });
	await saveObjectiveEngine();
	expect((await call([modelA])).map((item) => item.rid)).toEqual([first.rid]);
	const second = createSubmission(b.rid, { modelRid: modelA, modelVersionRid: "v2" });
	const other = createSubmission(b.rid, { modelRid: modelB, modelVersionRid: "v3" });
	try {
		await saveObjectiveEngine();
		expect((await call([modelA])).map((item) => item.rid)).toEqual([first.rid, second.rid]);
		expect((await call([modelB])).map((item) => item.rid)).toEqual([other.rid]);
		second.archived = true;
		await saveObjectiveEngine();
		expect((await kvGet<{ submissions: Array<{ rid: string; archived: boolean }> }>("foundryml", "objective-engine"))?.submissions.find((item) => item.rid === second.rid)?.archived).toBe(true);
		expect((await call([modelA])).map((item) => item.rid)).toEqual([first.rid]);
		expect(await call(["missing-model"])).toEqual([]);
	} finally {
		first.archived = true;
		second.archived = true;
		other.archived = true;
		await saveObjectiveEngine();
	}
});

import { expect, test } from "bun:test";
import { kvGet } from "../db";
import evaluationsService from "../services/models-evaluations";

const call = async (method: string, path: string, payload: unknown = {}, raw?: string, status = 200) => {
	const url = new URL(path, "http://localhost");
	const response = await evaluationsService.handle({
		req: new Request(url, { method, body: raw }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	expect(response?.status).toBe(status);
	if (!response) throw new Error(`No handler for ${method} ${path}`);
	return response;
};

const createSet = async (modelRid: string, name: string) =>
	(await call("POST", "/models/api/evaluations/evaluation-sets", { modelRid, name })).json();

const start = async (setRid: string, modelVersionRids: string[]) =>
	(await call("POST", `/models/api/evaluations/evaluation-sets/${setRid}/start`, { modelVersionRids })).json();

const get = async (rid: string) => (await call("GET", `/models/api/evaluations/${rid}`)).json();

test("evaluation lifecycle persists metrics, parameters and binary artifacts", async () => {
	const modelRid = `model-${crypto.randomUUID()}`;
	const set = await createSet(modelRid, "holdout");
	const listed = await (await call("GET", `/models/api/evaluations/evaluation-sets?modelRid=${modelRid}`)).json();
	expect(listed.evaluationSets.map((item: { rid: string }) => item.rid)).toEqual([set.rid]);
	const run = await start(set.rid, ["v1"]);
	expect(run.status).toEqual({ type: "running" });
	await call("PUT", `/models/api/evaluations/${run.rid}/log/metrics`, { metrics: { accuracy: 0.9 } }, undefined, 204);
	await call("PUT", `/models/api/evaluations/${run.rid}/log/parameters`, { parameters: { split: "20" } }, undefined, 204);
	await call("PUT", `/models/api/evaluations/${run.rid}/log/artifacts/table?name=confusion`, {}, "a,b\n1,2", 204);
	await call("PUT", `/models/api/evaluations/${run.rid}/log/image?name=sample&caption=holdout`, {}, "image-bytes", 204);
	const plot = '{"data":[{"x":[1,2],"y":[3,4]}]}';
	await call("PUT", `/models/api/evaluations/${run.rid}/log/plot?name=curve&plotLibrary=plotly&formatVersion=1`, {}, plot, 204);
	await call("PUT", `/models/api/evaluations/${run.rid}/commit`, {}, undefined, 204);
	const fetched = await get(run.rid);
	expect(fetched.status).toEqual({ type: "committed" });
	expect(fetched.metrics).toEqual({ accuracy: 0.9 });
	expect(fetched.parameters).toEqual({ split: "20" });
	expect(fetched.artifacts).toEqual([
		{ name: "sample", type: "image" },
		{ name: "curve", type: "plot" },
		{ name: "confusion", type: "table" },
	]);
	expect(await (await call("POST", "/models/api/evaluations/artifacts/table/read", { evaluationRid: run.rid, artifactName: "confusion" })).text()).toBe("a,b\n1,2");
	expect(await (await call("POST", "/models/api/evaluations/artifacts/plot/read", { evaluationRid: run.rid, artifactName: "curve" })).text()).toBe(plot);
	await call("POST", "/models/api/evaluations/artifacts/plot/read", { evaluationRid: run.rid, name: "missing" }, undefined, 404);
	const stored = await kvGet<{ entries: Array<[string, { images: Record<string, { data: string; caption: string }>; metrics: Record<string, number> }]> }>("models-evaluations", "evaluations");
	const persisted = stored?.entries.find(([rid]) => rid === run.rid)?.[1];
	expect(persisted?.images.sample).toEqual({ data: Buffer.from("image-bytes").toString("base64"), caption: "holdout" });
	expect(persisted?.metrics).toEqual({ accuracy: 0.9 });
	await call("DELETE", `/models/api/evaluations/${run.rid}`, {}, undefined, 204);
	await call("GET", `/models/api/evaluations/${run.rid}`, {}, undefined, 404);
	const afterDelete = await kvGet<{ entries: Array<[string, unknown]> }>("models-evaluations", "evaluations");
	expect(afterDelete?.entries.some(([rid]) => rid === run.rid)).toBe(false);
});

test("abort and init update version filters, batches and paginated listings", async () => {
	const version = `version-${crypto.randomUUID()}`;
	const set = await createSet(`model-${crypto.randomUUID()}`, "artifacts");
	const unrelated = await createSet(`model-${crypto.randomUUID()}`, "other");
	const run = await start(set.rid, ["old"]);
	await start(unrelated.rid, ["other"]);
	await call("PUT", `/models/api/evaluations/${run.rid}/abort`, {}, undefined, 204);
	expect((await get(run.rid)).status.type).toBe("aborted");
	await call("PUT", `/models/api/evaluations/${run.rid}/init`, { modelVersionRids: [version] }, undefined, 204);
	const batch = await (await call("POST", "/models/api/evaluations/batch", { evaluationRids: [run.rid, "missing"] })).json();
	expect(Object.keys(batch.evaluations)).toEqual([run.rid]);
	expect(batch.evaluations[run.rid].status.type).toBe("running");
	expect(batch.evaluations[run.rid].modelVersionRids).toEqual([version]);
	const sets = await (await call("POST", "/models/api/evaluations/evaluation-sets/batch-by-rid", { evaluationSetRids: [set.rid, "missing"] })).json();
	expect(Object.keys(sets.evaluationSets)).toEqual([set.rid]);
	const matching = await (await call("POST", "/models/api/evaluations/evaluation-sets/for-versions", { modelVersionRids: [version] })).json();
	expect(matching.evaluationSets.map((item: { rid: string }) => item.rid)).toEqual([set.rid]);
	const listed = await (await call("POST", "/models/api/evaluations/list", { evaluationSetRid: set.rid, modelVersionRid: version, pageSize: 1 })).json();
	expect(listed.evaluations.map((item: { rid: string }) => item.rid)).toEqual([run.rid]);
	expect((await (await call("POST", "/models/api/evaluations/list", { evaluationSetRid: set.rid, modelVersionRid: "old" })).json()).evaluations).toEqual([]);
	await Bun.sleep(2);
	const newer = await start(set.rid, [version]);
	const latest = await (await call("POST", `/models/api/evaluations/${set.rid}/latest-for-versions`, { modelVersionRids: [version, "missing"] })).json();
	expect(Object.keys(latest.evaluations)).toEqual([version]);
	expect(latest.evaluations[version].rid).toBe(newer.rid);
	const firstPage = await (await call("POST", "/models/api/evaluations/list", { evaluationSetRid: set.rid, pageSize: 1 })).json();
	expect(firstPage.evaluations[0].rid).toBe(newer.rid);
	expect(firstPage.nextPageToken).toBe("1");
	const secondPage = await (await call("POST", "/models/api/evaluations/list", { evaluationSetRid: set.rid, pageSize: 1, pageToken: firstPage.nextPageToken })).json();
	expect(secondPage.evaluations[0].rid).toBe(run.rid);
	expect(secondPage.nextPageToken).toBeNull();
});

test("batch lookup by name selects only requested names and model", async () => {
	const modelRid = `model-${crypto.randomUUID()}`;
	const name = `holdout-${crypto.randomUUID()}`;
	const target = await createSet(modelRid, name);
	await createSet(`model-${crypto.randomUUID()}`, name);
	await createSet(modelRid, "unrequested");
	const result = await (await call("POST", `/models/api/evaluations/evaluation-sets/batch-by-name?modelPathOrRid=${modelRid}`, { names: [name, "missing"] })).json();
	expect(Object.keys(result.evaluationSets)).toEqual([name]);
	expect(result.evaluationSets[name].rid).toBe(target.rid);
	const empty = await (await call("POST", `/models/api/evaluations/evaluation-sets/batch-by-name?modelPathOrRid=${modelRid}`, { names: ["missing"] })).json();
	expect(empty.evaluationSets).toEqual({});
});

test("run records a committed evaluation for requested versions", async () => {
	const set = await createSet(`model-${crypto.randomUUID()}`, "logic");
	const run = await (await call("POST", `/models/api/evaluations/${set.rid}/run`, { modelVersionRids: ["run-version"] })).json();
	expect(run.status).toEqual({ type: "committed" });
	expect((await get(run.rid)).modelVersionRids).toEqual(["run-version"]);
	await call("POST", "/models/api/evaluations/ri.models.main.evaluation-set.nope/run", {}, undefined, 404);
});

test("running an evaluation set records the model version the dialog selects", async () => {
	const version = `ri.models.main.model-version.${crypto.randomUUID()}`;
	const set = await createSet(`model-${crypto.randomUUID()}`, "launched");
	const run = await (await call("POST", `/models/api/evaluations/${set.rid}/run`, { targetModelVersion: version })).json();
	expect((await get(run.rid)).modelVersionRids).toEqual([version]);
	const latest = await (await call("POST", `/models/api/evaluations/${set.rid}/latest-for-versions`, { modelVersionRids: [version] })).json();
	expect(latest.evaluations[version].rid).toBe(run.rid);
});

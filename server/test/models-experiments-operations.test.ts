import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string, value?: unknown, bytes?: Uint8Array) => {
	const url = new URL(`http://localhost/models/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": bytes ? "application/octet-stream" : "application/json" },
		body: bytes ?? JSON.stringify(value),
	}), url, url.pathname);
	if (!response?.ok) throw new Error(`${method} ${path}: ${response?.status} ${await response?.text()}`);
	return response;
};
const post = async (path: string, value: unknown) => (await call("POST", path, value)).json();

test("model search indexes visible experiments, their parameters and their series", async () => {
	const modelRid = `ri.models.main.model.${crypto.randomUUID()}`;
	const { experimentRids } = await post("/experiments/experiment-set", { experiments: [
		{ modelRid, name: "alpha", tags: ["baseline"] }, { modelRid, name: "beta" },
	] });
	expect(experimentRids).toHaveLength(2);
	const [alpha, beta] = experimentRids;
	const { sessionRid } = await post("/experiments/session", { modelRid, name: "hidden" });
	const visible = async () => (await post("/experiments/search/v1", { modelRid })).experiments.map((e: {rid: string}) => e.rid).sort();
	expect(await visible()).toEqual([alpha, beta].sort());
	const initialized = await post(`/experiments/initialize-staged/${sessionRid}`, { name: "staged" });
	expect(initialized.name).toBe("staged");
	expect(await visible()).toEqual([alpha, beta, sessionRid].sort());
	await call("POST", `/experiments/${alpha}/log/parameters`, { parameters: { rate: 0.1 } });
	await call("POST", `/experiments/${beta}/log/series/batch`, { series: { loss: [{ value: 2 }] } });
	const first = await post("/experiments/search/v1", { modelRid, pageSize: 1 });
	expect(first.experiments).toHaveLength(1);
	expect(first.nextPageToken).toBe("1");
	const second = await post("/experiments/search/v1", { modelRid, pageSize: 1, pageToken: first.nextPageToken });
	expect(second.experiments[0].rid).not.toBe(first.experiments[0].rid);
	expect((await post("/experiments/search/v1", { modelRid, query: "ALP", tags: ["baseline"] })).experiments).toMatchObject([{rid:alpha,name:"alpha"}]);
	for (const path of ["/experiments/search/v1/get-parameters", "/experiments/search/v2/get-parameters"]) {
		expect((await post(path, { experimentRids: [alpha] })).parameters).toEqual(["rate"]);
		expect((await post(path, { experimentRids: [beta] })).parameters).toEqual([]);
	}
	for (const path of ["/experiments/search/v1/get-series", "/experiments/search/v2/get-series"]) {
		expect((await post(path, { experimentRids: [beta] })).series).toEqual(["loss"]);
		expect((await post(path, { experimentRids: [alpha] })).series).toEqual([]);
	}
});

test("tags, artifacts and explanation context are read back from the logged run", async () => {
	const modelRid = `ri.models.main.model.${crypto.randomUUID()}`;
	const {rid} = await post("/experiments", { modelRid, name: "trial" });
	await call("POST", `/experiments/${rid}/tag`, { tags: ["new", "keep"] });
	const tags = async () => (await (await call("GET", `/experiments/model-tags/${modelRid}`)).json()).tags;
	expect(await tags()).toEqual(["keep", "new"]);
	await call("DELETE", `/experiments/${rid}/tag`, { tags: ["new"] });
	expect(await tags()).toEqual(["keep"]);
	const canExplain = async () => (await (await call("GET", `/experiments/llm/${rid}/can-explain`)).json()).canExplain;
	expect(await canExplain()).toBe(false);
	await call("POST", `/experiments/${rid}/log/series/batch`, { series: { loss: [{ value: 2 }, { value: 0.5 }] } });
	expect(await canExplain()).toBe(true);
	await call("POST", `/experiments/${rid}/log/register-summary-metrics`, { metrics: ["loss"] });
	await call("POST", `/experiments/${rid}/log/plot`, { name: "curve", plot: {x:[1],y:[2]} });
	const bytes = new Uint8Array([255,0,97,16]);
	await call("POST", `/experiments/${rid}/log/image?seriesName=frame&step=3`, undefined, bytes);
	await call("POST", `/experiments/${rid}/log/artifacts/table?name=grid`, undefined, bytes);
	const table = await call("POST", "/experiments/artifacts/table/read", {experimentRid:rid, artifactName:"grid"});
	expect(new Uint8Array(await table.arrayBuffer())).toEqual(bytes);
	const image = await post("/experiments/series/read/v2", {experiments:[rid],series:{frame:{type:"series"}}});
	expect(image.experiments[rid].series.frame.series.imageV1.series).toMatchObject([{step:3,value:Buffer.from(bytes).toString("base64")}]);
	const run = await (await call("GET", `/experiments/${rid}`)).json();
	expect(run.artifacts).toContainEqual({name:"curve",type:"plot"});
	expect(run.summaryMetrics).toEqual(["loss"]);
	await call("PUT", `/experiments/llm/${rid}/context`, {context:"holdout results"});
	expect(await (await call("GET", `/experiments/llm/${rid}/context`)).json()).toEqual({context:"holdout results"});
	const { explanation } = await (await call("PUT", `/experiments/llm/${rid}/explain`, {locale:"en"})).json();
	expect(explanation).toContain("loss: 2 points, first 2, last 0.5");
	expect(explanation).toContain("holdout results");
});

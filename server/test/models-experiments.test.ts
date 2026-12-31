import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import experiments from "../services/models-experiments";

const call = async (method: string, path: string, payload: unknown = {}, raw?: string) => {
	const url = new URL(`http://localhost${path}`);
	const res = await experiments.handle({
		req: new Request(url, { method, body: raw }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	return res as Response;
};

const base = "/models/api/experiments";

test("an experiment logs parameters, series and tags and reads them back", async () => {
	const modelRid = "ri.models.main.model.exp-test";
	const created = await (await call("POST", base, { modelRid, name: "run one" })).json();
	const rid = created.rid as string;
	expect(rid).toStartWith("ri.models.main.experiment.");

	expect((await call("POST", `${base}/${rid}/log/parameters`, { parameters: { lr: 0.1, optimizer: "adam" } })).status).toBe(204);
	expect(
		(
			await call("POST", `${base}/${rid}/log/series/batch`, {
				series: { loss: [{ step: 0, value: 1 }, { step: 1, value: 0.5 }] },
			})
		).status,
	).toBe(204);
	expect((await call("POST", `${base}/${rid}/tag`, { tags: ["baseline"] })).status).toBe(204);

	const fetched = await (await call("GET", `${base}/${rid}`)).json();
	expect(fetched.parameters.map((item: any) => item.name).sort()).toEqual(["lr", "optimizer"]);
	expect(fetched.seriesMetadata[0]).toMatchObject({ name: "loss", size: 2 });
	expect(fetched.tags).toEqual(["baseline"]);

	const read = await (await call("POST", `${base}/series/read/v2`, { experiments: [rid], series: { loss: [{ pageSize: 1, offset: 1 }] } })).json();
	expect(read.experiments[rid].series.loss.paginatedSeries.totalSeriesValues).toBe(2);
	expect(read.experiments[rid].series.loss.paginatedSeries.series.doubleV1.series).toHaveLength(1);

	const tags = await (await call("GET", `${base}/model-tags/${modelRid}`)).json();
	expect(tags.tags).toEqual(["baseline"]);

	await call("DELETE", `${base}/${rid}/tag`, { tags: ["baseline"] });
	expect((await (await call("GET", `${base}/${rid}`)).json()).tags).toEqual([]);

	const listed = await (await call("POST", `${base}/list`, { modelRid })).json();
	expect(listed.experiments.map((item: any) => item.rid)).toContain(rid);
});

test("batch, binary artifacts, context and parquet use recorded experiment state", async () => {
	const created = await (await call("POST", base, { name: "artifact run" })).json();
	const rid = created.rid;
	const batch = await (await call("GET", `${base}?experimentRids=${rid}&experimentRids=missing`)).json();
	expect(Object.keys(batch.experiments)).toEqual([rid]);
	const initialized = await (await call("POST", `${base}/initialize-staged/${rid}`, { name: "initialized" })).json();
	expect(initialized.name).toBe("initialized");
	expect(initialized.status.type).toBe("running");
	await call("POST", `${base}/${rid}/log/series/batch`, { series: { loss: [{ step: 3, timestamp: 100, value: 0.25 }] } });
	expect((await call("POST", `${base}/${rid}/log/register-summary-metrics`, { metrics: ["loss"] })).status).toBe(204);
	expect((await call("POST", `${base}/${rid}/log/plot`, { name: "curve", plot: { x: [1, 2] } })).status).toBe(204);
	expect((await call("POST", `${base}/${rid}/log/image?seriesName=sample&step=2&caption=sample`, {}, "image data")).status).toBe(204);
	expect((await call("POST", `${base}/${rid}/log/artifacts/table?name=results`, {}, "a,b\n1,2")).status).toBe(204);
	expect(await (await call("POST", `${base}/artifacts/table/read`, { experimentRid: rid, artifactName: "results" })).text()).toBe("a,b\n1,2");
	expect((await call("POST", `${base}/artifacts/table/read`, { experimentRid: rid, artifactName: "missing" })).status).toBe(404);
	const fetched = await (await call("GET", `${base}/${rid}`)).json();
	expect(fetched.summaryMetrics).toEqual(["loss"]);
	expect(fetched.artifacts.map((item: any) => item.name).sort()).toEqual(["curve", "results"]);
	const image = await (await call("POST", `${base}/series/read/v2`, { experiments: [rid], series: { sample: { type: "series" } } })).json();
	expect(Buffer.from(image.experiments[rid].series.sample.series.imageV1.series[0].value, "base64").toString()).toBe("image data");
	expect(image.experiments[rid].series.sample.series.imageV1.series[0].caption).toBe("sample");
	expect((await call("PUT", `${base}/llm/${rid}/context`, { context: "training context" })).status).toBe(204);
	expect(await (await call("GET", `${base}/llm/${rid}/context`)).json()).toEqual({ context: "training context" });
	const result = await call("POST", `${base}/series/read/parquet`, { experiments: [rid], seriesNames: ["loss"] });
	expect(result.status).toBe(200);
	const dir = await mkdtemp(join(tmpdir(), "experiment-test-"));
	try {
		const file = join(dir, "series.parquet");
		await writeFile(file, new Uint8Array(await result.arrayBuffer()));
		const db = await DuckDBInstance.create(":memory:");
		const conn = await db.connect();
		const rows = await conn.runAndReadAll(`select series, step, value from read_parquet('${file}')`);
		expect(rows.getRowObjectsJson()).toEqual([{ series: "loss", step: "3", value: 0.25 }]);
		conn.closeSync();
		db.closeSync();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("logging against an unknown experiment is a not found error", async () => {
	const res = await call("POST", `${base}/ri.models.main.experiment.missing/log/parameters`, {});
	expect(res.status).toBe(404);
});

test("unknown experiment subpaths fall through", async () => {
	expect(await experiments.handle({
		req: new Request("http://localhost/models/api/experiments/x/nothing"),
		url: new URL("http://localhost/models/api/experiments/x/nothing"),
		path: "/models/api/experiments/x/nothing",
		method: "GET",
		body: async () => ({}),
	})).toBeUndefined();
});

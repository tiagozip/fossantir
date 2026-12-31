import { expect, test } from "bun:test";
import { stopWorkers } from "../lib/ml/workers";
import { commitCsv, createDatasetAt, toCsv } from "../lib/dataset-write";
import { dispatch, loadServices } from "../router";
import { settleMlRuns } from "../services/ml-toolkit";

await loadServices();

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, value: await response.json() };
};

const rows = Array.from({ length: 8 }, (_, index) => [`question ${index % 2}`, index % 2 ? "answer blue" : "answer red"]);
const data = { columns: ["prompt", "completion"], rows };

test("a language model is fine-tuned on dataset rows, its loss falls and it serves completions", async () => {
	const base = await call("/models/api/ml/train?wait=true", "POST", {
		spec: { framework: "transformers", task: "llm-finetune", promptColumn: "prompt", completionColumn: "completion", params: { epochs: 1, batchSize: 4, maxSteps: 0, learningRate: 0 } },
		data,
	});
	expect(base.value.error ?? base.value.status).toBe("SUCCEEDED");
	const datasetRid = createDatasetAt(`fine-tuning-${crypto.randomUUID()}`);
	commitCsv(datasetRid, "master", "SNAPSHOT", toCsv(data.columns, rows), data.columns.map((name) => ({ name, type: "STRING" })));
	const tuned = await call("/models/api/ml/train?wait=true", "POST", {
		spec: { framework: "transformers", task: "llm-finetune", promptColumn: "prompt", completionColumn: "completion", params: { epochs: 100, batchSize: 4, learningRate: 0.003, maxLength: 24 } },
		datasetRid,
	});
	try {
		expect(tuned.status).toBe(200);
		expect(tuned.value.error ?? tuned.value.status).toBe("SUCCEEDED");
		expect(tuned.value.metrics.steps).toBe(200);
		expect(tuned.value.metrics.final_loss).toBeLessThan(tuned.value.metrics.first_loss * 0.9);
		const metadata = await call(`/models/api/ml/versions/${tuned.value.modelVersionRid}/metadata`);
		expect(metadata.value).toMatchObject({ framework: "transformers", task: "llm-finetune", trainedRows: 8 });
		const schema = await call(`/models/api/ml/versions/${tuned.value.modelVersionRid}/schema`);
		expect(schema.value.outputs[0].name).toBe("completion");
		const prompts = [{ prompt: "user: question 0\nassistant:" }, { prompt: "user: question 1\nassistant:" }];
		const before = await call(`/models/api/models/${base.value.modelRid}/predict`, "POST", { rows: prompts, maxNewTokens: 6 });
		const after = await call(`/models/api/models/${tuned.value.modelRid}/predict`, "POST", { rows: prompts, maxNewTokens: 6 });
		expect({ status: after.status, error: after.status === 200 ? undefined : after.value }).toEqual({ status: 200, error: undefined });
		expect(after.value.predictions).toHaveLength(2);
		expect(after.value.predictions).not.toEqual(before.value.predictions);
		expect(after.value.predictions.join(" ")).toMatch(/answer|red|blue/);
		const run = await call(`/models/api/ml/runs/${tuned.value.rid}`);
		expect(run.value.status).toBe("SUCCEEDED");
		expect(run.value.modelVersionRid).toBe(tuned.value.modelVersionRid);
	} finally {
		await settleMlRuns();
		await stopWorkers();
	}
}, 900_000);

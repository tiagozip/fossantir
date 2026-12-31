import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { stopWorkers } from "../lib/ml/workers";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

const source = `
import os
import pickle


def load(directory):
    with open(os.path.join(directory, "model.pkl"), "rb") as handle:
        return pickle.load(handle)


def predict(model, rows):
    return model.predict([[row["x"]] for row in rows]).tolist()
`;

test("import an externally trained sklearn artifact and predict through the model API", async () => {
	const previous = process.env.FOSSANTIR_ML_CUSTOM_PYTHON;
	process.env.FOSSANTIR_ML_CUSTOM_PYTHON = "1";
	try {
		const trainer = Bun.spawn(["uv", "run", "-q", "--offline", "--with", "scikit-learn", "--with", "numpy", "--with", "pandas", "python", "-c", `
import base64
import pickle
from sklearn.linear_model import LinearRegression
model = LinearRegression().fit([[0], [1], [2], [3]], [7, 10, 13, 16])
print(base64.b64encode(pickle.dumps(model)).decode())
`], { stdout: "pipe", stderr: "pipe" });
		const [artifact, stderr, exit] = await Promise.all([new Response(trainer.stdout).text(), new Response(trainer.stderr).text(), trainer.exited]);
		expect({ exit, stderr }).toEqual({ exit: 0, stderr: "" });
		const imported = await call("/models/api/ml/adapters", "POST", {
			name: `external-regression-${crypto.randomUUID()}`,
			spec: {
				task: "tabular-regression",
				packages: ["scikit-learn"],
				inputs: [{ name: "x", type: "double", required: true }],
				outputs: [{ name: "prediction", type: "double" }],
			},
			files: { "adapter.py": source, "model.pkl": { base64: artifact.trim() } },
		});
		const predict = (rows: { x: number }[]) => call(`/models/api/models/${imported.modelRid}/predict`, "POST", { modelVersionRid: imported.modelVersionRid, rows });
		const first = await predict([{ x: 4 }, { x: -2 }]);
		expect(first.modelVersionRid).toBe(imported.modelVersionRid);
		expect(first.predictions[0]).toBeCloseTo(19, 8);
		expect(first.predictions[1]).toBeCloseTo(1, 8);
		const second = await predict([{ x: 9 }]);
		expect(second.predictions[0]).toBeCloseTo(34, 8);
		const stored = await kvGet("models", "studio");
		expect(JSON.stringify(stored)).toContain(imported.modelVersionRid);
		const files = await call(`/models/api/ml/versions/${imported.modelVersionRid}/artifact`);
		const weights = files.files.find((file: { path: string }) => file.path === "model.pkl");
		expect(weights).toBeDefined();
		const url = new URL(`http://localhost${weights.url}`);
		const downloaded = await dispatch(new Request(url), url, url.pathname);
		expect(downloaded?.status).toBe(200);
		expect(Buffer.from(await downloaded!.arrayBuffer()).toString("base64")).toBe(artifact.trim());
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_ML_CUSTOM_PYTHON;
		else process.env.FOSSANTIR_ML_CUSTOM_PYTHON = previous;
		await stopWorkers();
	}
}, 60000);

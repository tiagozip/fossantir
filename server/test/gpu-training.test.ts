import { afterAll, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pg } from "../db";
import { stopWorkers } from "../lib/ml/workers";
import { branches, dataDir, files, flush, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, value: await response.json() };
};

const provisionedPython = "/var/lib/fossantir/rocm-venv/bin/python";
const configuredPython = process.env.FOSSANTIR_ML_GPU_PYTHON;
const python = configuredPython ?? (existsSync(provisionedPython) ? provisionedPython : undefined);
const settings = configuredPython ? {} : {
	FOSSANTIR_ML_GPU_PYTHON: python,
	HSA_OVERRIDE_GFX_VERSION: process.env.HSA_OVERRIDE_GFX_VERSION ?? "10.3.0",
	AMD_SERIALIZE_KERNEL: process.env.AMD_SERIALIZE_KERNEL ?? "3",
};
const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
const createdRids: string[] = [];

afterAll(async () => {
	stopWorkers();
	for (const [key, value] of Object.entries(previous)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	for (const rid of createdRids) {
		rmSync(join(dataDir, "datasets", rid), { recursive: true, force: true });
		for (const list of [resources, branches, schemas, transactions, files])
			for (let i = list.length - 1; i >= 0; i--)
				if ((list[i] as { rid?: string; datasetRid?: string }).rid === rid || (list[i] as { datasetRid?: string }).datasetRid === rid)
					list.splice(i, 1);
	}
	await flush();
	if (python) {
		await pg`delete from kv where namespace = 'ml-toolkit'`;
		await pg`delete from kv where namespace = 'models' and key = 'studio'`;
	}
});

test.skipIf(!python)("trains deep learning models on a real GPU and serves predictions from the persisted artifact", async () => {
	Object.assign(process.env, settings);

	const rows = Array.from({ length: 24 }, (_, index) => {
		const x1 = (index + 1) * 0.5;
		const x2 = (index % 4) * 1.5;
		return [x1, x2, 4 * x1 - 2 * x2 + 3];
	});
	const trained = await call("/models/api/ml/train?wait=true", "POST", {
		name: "gpu-pytorch-regressor",
		spec: {
			framework: "pytorch",
			task: "tabular-regression",
			target: "y",
			features: ["x1", "x2"],
			gpu: true,
			params: { epochs: 120, learningRate: 0.04, hidden: [32, 16] },
		},
		data: { columns: ["x1", "x2", "y"], rows },
	});
	expect(trained.status).toBe(200);
	expect(trained.value.error ?? trained.value.status).toBe("SUCCEEDED");
	expect(trained.value.metrics.r2).toBeGreaterThan(0.95);

	const { modelRid, modelVersionRid } = trained.value;
	const metadata = await call(`/models/api/ml/versions/${modelVersionRid}/metadata`);
	expect(metadata.status).toBe(200);
	createdRids.push(metadata.value.artifact.datasetRid);
	expect(metadata.value.device).toBe("cuda");
	expect(metadata.value.gpuDevice).toMatch(/\S/);
	expect(String(metadata.value.gpuRuntime)).toMatch(/^(hip|cuda) /);

	const artifact = await call(`/models/api/ml/versions/${modelVersionRid}/artifact`);
	expect(artifact.status).toBe(200);
	expect(artifact.value.files.map((file: { path: string }) => file.path)).toContain("weights.pt");

	const predicted = await call(`/models/api/models/${modelRid}/predict`, "POST", {
		rows: [
			{ x1: 2.0, x2: 1.5 },
			{ x1: 5.0, x2: 3.0 },
		],
	});
	expect(predicted.status).toBe(200);
	expect(predicted.value.predictions[0]).toBeCloseTo(8.0, 0);
	expect(predicted.value.predictions[1]).toBeCloseTo(17.0, 0);
});

test("deep learning GPU requests fail instead of silently training on the CPU", async () => {
	const directory = await mkdtemp(join(tmpdir(), "fossantir-gpu-check-"));
	try {
		const stub = join(directory, "torch.py");
		await writeFile(stub, "class Cuda:\n    def is_available(self):\n        return False\ncuda = Cuda()\n");
		const harness = join(directory, "check.py");
		const runner = join(import.meta.dir, "../lib/ml/py/runner.py");
		await writeFile(join(directory, "mlcommon.py"), "import json\nclass MlError(Exception):\n    pass\nHISTORY = []\ndef read_json(path):\n    with open(path) as file:\n        return json.load(file)\ndef write_json(path, value):\n    with open(path, 'w') as file:\n        json.dump(value, file)\ndef jsonable(value):\n    return value\n");
		await writeFile(harness, `import importlib.util\nimport json\nimport sys\nimport types\nimport mlcommon\nspec = importlib.util.spec_from_file_location("ml_runner", ${JSON.stringify(runner)})\nrunner = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(runner)\nrunner.family = lambda framework, task: types.SimpleNamespace(train=lambda spec, directory: {"device": "cpu"})\ntry:\n    runner.run_train(sys.argv[1])\nexcept runner.MlError as error:\n    print(str(error))\n    sys.exit(2)\n`);
		const specPath = join(directory, "spec.json");
		for (const framework of ["pytorch", "transformers"]) {
			await writeFile(specPath, JSON.stringify({ framework, task: "tabular-regression", gpu: true, outDir: join(directory, "out") }));
			const process = Bun.spawn(["python3", harness, specPath], { stdout: "pipe", stderr: "pipe" });
			const text = await new Response(process.stdout).text();
			expect(await process.exited).toBe(2);
			expect(text).toContain("no CUDA or ROCm device");
		}
		await writeFile(specPath, JSON.stringify({ framework: "pytorch", task: "tabular-regression", gpu: false, outDir: join(directory, "out") }));
		const process = Bun.spawn(["python3", harness, specPath], { stdout: "pipe", stderr: "pipe" });
		expect(await process.exited).toBe(0);
		expect(JSON.parse(await readFile(join(directory, "out/manifest.json"), "utf8")).device).toBe("cpu");
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

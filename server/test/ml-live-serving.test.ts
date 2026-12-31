import { expect, test } from "bun:test";
import * as store from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		body: payload ? JSON.stringify(payload) : undefined,
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return {
		status: response.status,
		value: response.status === 204 ? undefined : await response.json(),
	};
};

const live = "/foundry-ml-live/api/liveDeployments";

const train = async (modelRid: string) => {
	const datasetRid = `ri.foundry.main.dataset.live-serving-${crypto.randomUUID()}`;
	const time = new Date().toISOString();
	store.resources.push({
		rid: datasetRid,
		name: "live-serving-dataset",
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: time,
		updatedAt: time,
		schema: {
			fields: [
				{ name: "a", type: "DOUBLE" },
				{ name: "b", type: "DOUBLE" },
				{ name: "target", type: "DOUBLE" },
			],
		},
	});
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	store.transactions.push({
		rid: transactionRid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: time,
		closedAt: time,
	});
	const lines = Array.from({ length: 20 }, (_, i) => {
		const a = i + 1;
		const b = (i * 7) % 5;
		return `${a},${b},${2 * a + 3 * b + 1}`;
	});
	store.files.push({
		datasetRid,
		transactionRid,
		path: "data.csv",
		sizeBytes: 200,
		content: `a,b,target\n${lines.join("\n")}\n`,
	});
	const studio = (await call("/models/api/studio", "POST", { name: "Live studio" })).value.modelStudio;
	const config = (await call(`/models/api/studio/${studio.rid}/config`, "POST", { name: "Live config" })).value.config;
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}`, "POST", {
		trainerId: "ri.models..trainer.tabular-regression",
		workerConfig: {
			inputs: {
				trainingData: {
					dataset: {
						rid: datasetRid,
						columnMapping: { target_column: ["target"], feature_columns: ["a", "b"] },
					},
				},
			},
			outputs: { model: { model: { modelRid } } },
			customConfig: { presets: "medium_quality", metric: "mean_squared_error", time_limit: 7200 },
		},
	});
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}/launch/v2`, "POST", {});
	await (await import("../services/models")).settleTraining();
	const run = (await call(`/models/api/studio/${studio.rid}/config/${config.rid}/runs`, "GET")).value.runs[0];
	expect(run.status).toBe("SUCCEEDED");
	return run.modelVersionRid as string;
};

test("live deployment serves a trained model with validation, lifecycle and metrics", async () => {
	const modelRid = `ri.models.main.model.live-${crypto.randomUUID()}`;
	const versionRid = await train(modelRid);

	const created = await call(live, "POST", { modelRid, name: "Serving test", replicas: 2 });
	expect(created.status).toBe(200);
	const deployment = created.value;
	expect(deployment.bound).toBe(true);
	expect(deployment.status).toBe("AVAILABLE");
	expect(deployment.replicas).toBe(2);
	expect(deployment.modelVersionRid).toBe(versionRid);
	expect(deployment.inputSchema.map((f: { name: string }) => f.name)).toEqual(["a", "b"]);
	const base = `${live}/${encodeURIComponent(deployment.liveDeploymentRid)}`;

	const good = await call(`${base}/transformJson`, "POST", {
		input: { rows: [{ a: 11, b: 2 }, { a: "12", b: "3" }, { a: 13, b: 0, extra: "x" }] },
	});
	expect(good.status).toBe(200);
	expect(good.value.status).toBe("SUCCEEDED");
	const { predictions, rows } = good.value.output;
	expect(predictions).toHaveLength(3);
	expect(predictions[0]).toBeCloseTo(29, 0);
	expect(predictions[1]).toBeCloseTo(34, 0);
	expect(predictions[2]).toBeCloseTo(27, 0);
	expect(rows[2].extra).toBe("x");
	expect(rows[1].prediction).toBe(predictions[1]);

	const missing = await call(`${base}/transformJson`, "POST", {
		input: { rows: [{ a: 1, b: 1 }, { a: 2 }] },
	});
	expect(missing.status).toBe(400);
	expect(missing.value.errorCode).toBe("INVALID_ARGUMENT");
	expect(missing.value.errorName).toBe("Default:InvalidArgument");
	expect(missing.value.parameters.rowIndex).toBe(1);
	expect(missing.value.parameters.field).toBe("b");

	const garbage = await call(`${base}/transformJson`, "POST", {
		input: { rows: [{ a: "abc", b: 1 }] },
	});
	expect(garbage.status).toBe(400);
	expect(garbage.value.parameters.field).toBe("a");

	const scaled = await call(base, "PATCH", { replicas: 4 });
	expect(scaled.status).toBe(200);
	expect(scaled.value.status).toBe("SCALING");
	expect(scaled.value.replicas).toBe(4);
	expect(
		(await call(`${base}/transformJson`, "POST", { input: [{ a: 1, b: 1 }] })).status,
	).toBe(200);
	await Bun.sleep(300);
	expect((await call(base, "GET")).value.status).toBe("AVAILABLE");

	const stopped = await call(`${base}/stop`, "POST");
	expect(stopped.value.status).toBe("STOPPED");
	expect(stopped.value.activeReplicas).toBe(0);
	expect((await call(`${base}/stop`, "POST")).status).toBe(409);
	const rejected = await call(`${base}/transformJson`, "POST", { input: { rows: [{ a: 1, b: 1 }] } });
	expect(rejected.status).toBe(409);
	expect(rejected.value.errorName).toBe("Default:Conflict");

	const metrics = (await call(`${base}/metrics`, "GET")).value;
	expect(metrics.requestCount).toBe(5);
	expect(metrics.rowCount).toBe(3 + 2 + 1 + 1);
	expect(metrics.errorCount).toBe(3);
	expect(metrics.latencyMs.p50).toBeGreaterThan(0);
	expect(metrics.latencyMs.p95).toBeGreaterThanOrEqual(metrics.latencyMs.p50);

	const restarted = await call(`${base}/start`, "POST");
	expect(restarted.value.status).toBe("SCALING");
	expect((await call(base, "PUT", { name: "Renamed" })).value.name).toBe("Renamed");
	expect(
		(await call(live, "GET")).value.values.some(
			(item: { liveDeploymentRid: string }) => item.liveDeploymentRid === deployment.liveDeploymentRid,
		),
	).toBe(true);

	expect((await call(base, "DELETE")).status).toBe(204);
	expect((await call(base, "GET")).status).toBe(404);
	expect((await call(`${base}/transformJson`, "POST", { input: [] })).status).toBe(404);
});

test("live deployment rejects invalid replicas and unknown versions", async () => {
	const modelRid = `ri.models.main.model.live-${crypto.randomUUID()}`;
	await train(modelRid);
	const badReplicas = await call(live, "POST", { modelRid, replicas: 1000 });
	expect(badReplicas.status).toBe(400);
	const created = (await call(live, "POST", { modelRid })).value;
	const base = `${live}/${encodeURIComponent(created.liveDeploymentRid)}`;
	const unknown = await call(base, "PATCH", { modelVersionRid: "ri.models.main.model-version.nope" });
	expect(unknown.status).toBe(404);
	expect((await call(base, "PATCH", { replicas: 0 })).value.status).toBe("STOPPED");
});

test("a live deployment can be backed by a remote modal endpoint", async () => {
	const { setComputeFetch } = await import("../lib/compute/http");
	const modelRid = `ri.models.main.model.live-${crypto.randomUUID()}`;
	await train(modelRid);
	const badBackend = await call(live, "POST", {
		modelRid,
		backend: { provider: "lambda", url: "https://example.modal.run" },
	});
	expect(badBackend.status).toBe(400);
	process.env.FOSSANTIR_MODAL_URL = "https://ws--fossantir-compute-api.modal.run";
	process.env.FOSSANTIR_MODAL_TOKEN_ID = "wk-live";
	process.env.FOSSANTIR_MODAL_TOKEN_SECRET = "ws-live";
	const seen: { url: string; headers: Record<string, string>; body: { rows: unknown[] } }[] = [];
	setComputeFetch(async (url, init) => {
		const body = JSON.parse(String(init?.body));
		seen.push({ url, headers: init?.headers as Record<string, string>, body });
		if (body.rows.length > 2) return new Response("overloaded", { status: 503 });
		return Response.json({ predictions: body.rows.map((_: unknown, index: number) => index * 10) });
	});
	try {
		const created = (
			await call(live, "POST", {
				modelRid,
				backend: { provider: "modal", url: "https://ws--serve-predict.modal.run" },
			})
		).value;
		expect(created.backend).toEqual({ provider: "modal", url: "https://ws--serve-predict.modal.run" });
		const base = `${live}/${encodeURIComponent(created.liveDeploymentRid)}`;
		const served = await call(`${base}/transformJson`, "POST", { input: [{ a: 1, b: 2 }, { a: 3, b: 4 }] });
		expect(served.status).toBe(200);
		expect(served.value.output.predictions).toEqual([0, 10]);
		expect(served.value.output.backend).toBe("modal");
		expect(seen[0].url).toBe("https://ws--serve-predict.modal.run");
		expect(seen[0].headers["Modal-Key"]).toBe("wk-live");
		const failed = await call(`${base}/transformJson`, "POST", {
			input: [{ a: 1, b: 2 }, { a: 3, b: 4 }, { a: 5, b: 6 }],
		});
		expect(failed.status).toBe(409);
		expect(failed.value.parameters.message).toContain("503");
		const metrics = (await call(`${base}/metrics`, "GET")).value;
		expect(metrics.errorCount).toBe(1);
		const local = (await call(base, "PATCH", { backend: null })).value;
		expect(local.backend).toBeNull();
		const inProcess = await call(`${base}/transformJson`, "POST", { input: [{ a: 1, b: 2 }] });
		expect(inProcess.value.output.backend).toBeUndefined();
	} finally {
		setComputeFetch();
		delete process.env.FOSSANTIR_MODAL_URL;
		delete process.env.FOSSANTIR_MODAL_TOKEN_ID;
		delete process.env.FOSSANTIR_MODAL_TOKEN_SECRET;
	}
});

const serveTemplate = async (store: string, payload: unknown) => {
	const { join } = await import("node:path");
	const proc = Bun.spawn(
		["python3", join(import.meta.dir, "..", "lib", "compute", "remote", "serve.py"), store],
		{ stdin: new Blob([JSON.stringify(payload)]), stdout: "pipe", stderr: "pipe" },
	);
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) return new Response(stderr, { status: 500 });
	return new Response(stdout, { headers: { "content-type": "application/json" } });
};

test.each(["modal", "beam"])(
	"deployRemote registers the model on the %s serving template and serves through it",
	async (provider) => {
		const { setComputeFetch } = await import("../lib/compute/http");
		const { mkdtempSync, rmSync } = await import("node:fs");
		const { tmpdir } = await import("node:os");
		const store = mkdtempSync(`${tmpdir()}/fossantir-serve-`);
		const env: Record<string, string> =
			provider === "modal"
				? {
						FOSSANTIR_MODAL_URL: "https://ws--fossantir-compute-api.modal.run",
						FOSSANTIR_MODAL_TOKEN_ID: "wk",
						FOSSANTIR_MODAL_TOKEN_SECRET: "ws",
					}
				: {
						FOSSANTIR_BEAM_TOKEN: "beam",
						FOSSANTIR_BEAM_SERVE_URL: "https://fossantir-serve-abc.app.beam.cloud",
					};
		Object.assign(process.env, env);
		const urls: string[] = [];
		setComputeFetch(async (url, init) => {
			urls.push(`${init?.method} ${url}`);
			const body = JSON.parse(String(init?.body));
			if (url.includes("/models/"))
				return serveTemplate(store, {
					register: { modelVersionRid: decodeURIComponent(url.split("/models/")[1]), ...body },
				});
			return serveTemplate(store, body);
		});
		try {
			const modelRid = `ri.models.main.model.live-${crypto.randomUUID()}`;
			await train(modelRid);
			const created = (await call(live, "POST", { modelRid })).value;
			const base = `${live}/${encodeURIComponent(created.liveDeploymentRid)}`;
			const local = (await call(`${base}/transformJson`, "POST", { input: [{ a: 11, b: 2 }, { a: 4, b: 9 }] }))
				.value.output.predictions;
			const deployed = await call(`${base}/deployRemote`, "POST", { provider });
			expect(deployed.status).toBe(200);
			expect(deployed.value.backend.provider).toBe(provider);
			expect(deployed.value.backend.url).toBe(
				provider === "modal"
					? "https://ws--fossantir-compute-api.modal.run/predict"
					: "https://fossantir-serve-abc.app.beam.cloud",
			);
			const served = (await call(`${base}/transformJson`, "POST", { input: [{ a: 11, b: 2 }, { a: 4, b: 9 }] }))
				.value.output;
			expect(served.backend).toBe(provider);
			expect(served.predictions).toEqual(local);
			expect(urls).toHaveLength(2);
			const unknown = await call(`${base}/deployRemote`, "POST", { provider: "lambda" });
			expect(unknown.status).toBe(400);
		} finally {
			setComputeFetch();
			for (const key of Object.keys(env)) delete process.env[key];
			rmSync(store, { recursive: true, force: true });
		}
	},
);

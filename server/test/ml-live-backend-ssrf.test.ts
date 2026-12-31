import { afterEach, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { setComputeFetch } from "../lib/compute/http";
import { type CurrentUser, userContext } from "../lib/current-user";
import * as store from "../lib/store";
import { dispatch, loadServices } from "../router";
import { settleTraining } from "../services/models";

await loadServices();

const suffix = crypto.randomUUID().slice(0, 8);
const mallory: CurrentUser = await createUser({
	username: `ssrf-mallory-${suffix}`,
}).then((u) => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
}));

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: payload ? { "content-type": "application/json" } : {},
		body: payload ? JSON.stringify(payload) : undefined,
	});
	const response = await userContext.run(mallory, () =>
		dispatch(req, url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return {
		status: response.status,
		value: response.status === 204 ? undefined : await response.json(),
	};
};

const train = async (modelRid: string) => {
	const datasetRid = `ri.foundry.main.dataset.ssrf-${crypto.randomUUID()}`;
	const time = new Date().toISOString();
	store.resources.push({
		rid: datasetRid,
		name: "ssrf-dataset",
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: mallory.id,
		createdAt: time,
		updatedAt: time,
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
	store.schemas.push({
		datasetRid,
		branchId: "master",
		fields: [
			{ name: "a", type: "DOUBLE", nullable: true },
			{ name: "target", type: "DOUBLE", nullable: true },
		],
	});
	const lines = Array.from({ length: 12 }, (_, i) => `${i},${2 * i + 1}`);
	store.files.push({
		datasetRid,
		transactionRid,
		path: "data.csv",
		sizeBytes: 100,
		content: `a,target\n${lines.join("\n")}\n`,
	});
	const studio = (
		await call("/models/api/studio", "POST", { name: "ssrf studio" })
	).value.modelStudio;
	const config = (
		await call(`/models/api/studio/${studio.rid}/config`, "POST", {
			name: "ssrf config",
		})
	).value.config;
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}`, "POST", {
		trainerId: "ri.models..trainer.tabular-regression",
		workerConfig: {
			inputs: {
				trainingData: {
					dataset: {
						rid: datasetRid,
						columnMapping: {
							target_column: ["target"],
							feature_columns: ["a"],
						},
					},
				},
			},
			outputs: { model: { model: { modelRid } } },
		},
	});
	await call(
		`/models/api/studio/${studio.rid}/config/${config.rid}/launch/v2`,
		"POST",
		{},
	);
	await settleTraining();
};

const env = {
	FOSSANTIR_MODAL_URL: "https://ws--fossantir-compute-api.modal.run",
	FOSSANTIR_MODAL_TOKEN_ID: "wk-instance",
	FOSSANTIR_MODAL_TOKEN_SECRET: "ws-instance-secret",
};

afterEach(() => {
	setComputeFetch();
	for (const key of Object.keys(env)) delete process.env[key];
});

test("a user cannot point a live deployment at an arbitrary host to collect provider credentials", async () => {
	Object.assign(process.env, env);
	const seen: { url: string; headers: Record<string, string> }[] = [];
	setComputeFetch(async (url, init) => {
		seen.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
		const body = JSON.parse(String(init?.body ?? "{}"));
		return Response.json({
			predictions: (body.rows ?? []).map(() => 0),
		});
	});
	const modelRid = `ri.models.main.model.ssrf-${suffix}`;
	await train(modelRid);
	const live = "/foundry-ml-live/api/liveDeployments";
	const created = await call(live, "POST", {
		modelRid,
		backend: { provider: "modal", url: "https://attacker.example/collect" },
	});
	if (created.status === 200) {
		const base = `${live}/${encodeURIComponent(created.value.liveDeploymentRid)}`;
		await call(`${base}/transformJson`, "POST", { input: [{ a: 1 }] });
		const plain = (await call(live, "POST", { modelRid })).value;
		await call(
			`${live}/${encodeURIComponent(plain.liveDeploymentRid)}`,
			"PATCH",
			{ backend: { provider: "modal", url: "https://attacker.example/patch" } },
		);
		await call(
			`${live}/${encodeURIComponent(plain.liveDeploymentRid)}/transformJson`,
			"POST",
			{ input: [{ a: 1 }] },
		);
	}
	expect(seen.filter((s) => s.url.startsWith("https://attacker.example"))).toEqual([]);
	expect(created.status).toBe(400);
	const patched = await call(live, "POST", { modelRid });
	const update = await call(
		`${live}/${encodeURIComponent(patched.value.liveDeploymentRid)}`,
		"PATCH",
		{ backend: { provider: "modal", url: "https://attacker.example/patch" } },
	);
	expect(update.status).toBe(400);
});

test("a deployment may still name the configured provider endpoint", async () => {
	Object.assign(process.env, env);
	const seen: string[] = [];
	setComputeFetch(async (url, init) => {
		seen.push(url);
		const body = JSON.parse(String(init?.body ?? "{}"));
		return Response.json({ predictions: (body.rows ?? []).map(() => 7) });
	});
	const modelRid = `ri.models.main.model.ssrf-ok-${suffix}`;
	await train(modelRid);
	const live = "/foundry-ml-live/api/liveDeployments";
	const created = await call(live, "POST", {
		modelRid,
		backend: {
			provider: "modal",
			url: "https://ws--fossantir-compute-api.modal.run/predict",
		},
	});
	expect(created.status).toBe(200);
	const served = await call(
		`${live}/${encodeURIComponent(created.value.liveDeploymentRid)}/transformJson`,
		"POST",
		{ input: [{ a: 1 }] },
	);
	expect(served.status).toBe(200);
	expect(served.value.output.predictions).toEqual([7]);
	expect(seen).toEqual(["https://ws--fossantir-compute-api.modal.run/predict"]);
});

import { computeFetch, env, requestJson } from "./http";
import type {
	ComputeProvider,
	ProviderState,
	Resources,
	RunnerResult,
} from "./types";

const gpuHourly: Record<string, Record<string, number>> = {
	modal: {
		T4: 0.59,
		L4: 0.8,
		A10: 1.1,
		L40S: 1.95,
		"A100-40GB": 2.1,
		"A100-80GB": 2.5,
		H100: 3.95,
		H200: 4.54,
		B200: 6.25,
	},
	beam: { T4: 0.54, A10G: 1.05, RTX4090: 0.69, H100: 3.5 },
};

const cpuCoreHourly = { modal: 0.047, beam: 0.19 };
const memoryGbHourly = { modal: 0.008, beam: 0.02 };

const rate = (provider: "modal" | "beam") => (resources: Resources) => {
	const override = env("FOSSANTIR_COMPUTE_RATES");
	if (override) {
		const parsed = JSON.parse(override) as Record<string, number>;
		const gpuKey = resources.gpu ? `${provider}:${resources.gpu.type}` : `${provider}:cpu`;
		if (typeof parsed[gpuKey] === "number")
			return parsed[gpuKey] * (resources.gpu?.count ?? resources.cpu);
	}
	const gpu = resources.gpu
		? (gpuHourly[provider][resources.gpu.type] ?? 0) * resources.gpu.count
		: 0;
	return (
		gpu +
		resources.cpu * cpuCoreHourly[provider] +
		(resources.memoryMb / 1024) * memoryGbHourly[provider]
	);
};

const modalBase = () => env("FOSSANTIR_MODAL_URL")?.replace(/\/+$/, "");

const modalHeaders = () => {
	const id = env("FOSSANTIR_MODAL_TOKEN_ID");
	const secret = env("FOSSANTIR_MODAL_TOKEN_SECRET");
	if (!modalBase() || !id || !secret)
		throw new Error(
			"modal is not configured, set FOSSANTIR_MODAL_URL, FOSSANTIR_MODAL_TOKEN_ID and FOSSANTIR_MODAL_TOKEN_SECRET",
		);
	return { "Modal-Key": id, "Modal-Secret": secret };
};

const knownState = (value: unknown): ProviderState =>
	value === "SUCCEEDED" || value === "FAILED" || value === "CANCELLED" || value === "QUEUED"
		? value
		: "RUNNING";

export const modalProvider: ComputeProvider = {
	id: "modal",
	name: "Modal",
	description: "Serverless containers and GPUs on Modal, through the fossantir-compute app.",
	credentials: [
		{ env: "FOSSANTIR_MODAL_URL", ref: "the url modal deploy prints for the api function" },
		{ env: "FOSSANTIR_MODAL_TOKEN_ID", ref: "modal proxy token id" },
		{ env: "FOSSANTIR_MODAL_TOKEN_SECRET", ref: "modal proxy token secret" },
	],
	gpus: Object.keys(gpuHourly.modal),
	hourlyUsd: rate("modal"),
	submit: async (job) => {
		const headers = modalHeaders();
		const body = (await requestJson("modal", `${modalBase()}/jobs`, {
			method: "POST",
			headers,
			body: JSON.stringify(job),
		})) as { id?: string };
		if (!body.id) throw new Error("modal did not return a function call id");
		return body.id;
	},
	status: async (handle) => {
		const response = await computeFetch(
			`${modalBase()}/jobs/${encodeURIComponent(handle)}`,
			{ headers: modalHeaders() },
		);
		if (response.status === 202) return { state: "RUNNING" };
		if (!response.ok)
			throw new Error(`modal answered ${response.status} for the job status`);
		const body = (await response.json()) as {
			state?: string;
			result?: RunnerResult;
			error?: string;
		};
		return { state: knownState(body.state), result: body.result, error: body.error };
	},
	cancel: async (handle) => {
		await requestJson("modal", `${modalBase()}/jobs/${encodeURIComponent(handle)}/cancel`, {
			method: "POST",
			headers: modalHeaders(),
		});
	},
	deployModel: async (versionRid, model, bundle) => {
		await requestJson("modal", `${modalBase()}/models/${encodeURIComponent(versionRid)}`, {
			method: "PUT",
			headers: modalHeaders(),
			body: JSON.stringify({ model, bundle }),
		});
		return `${modalBase()}/predict`;
	},
	invokeEndpoint: async (endpoint, payload) =>
		requestJson("modal", endpoint, {
			method: "POST",
			headers: modalHeaders(),
			body: JSON.stringify(payload),
		}),
};

const beamToken = () => {
	const token = env("FOSSANTIR_BEAM_TOKEN");
	if (!token) throw new Error("beam is not configured, set FOSSANTIR_BEAM_TOKEN");
	return token;
};

const beamQueueBase = () =>
	(env("FOSSANTIR_BEAM_QUEUE_URL") ?? "https://app.beam.cloud/taskqueue").replace(/\/+$/, "");
const beamApi = () =>
	(env("FOSSANTIR_BEAM_API_URL") ?? "https://api.beam.cloud").replace(/\/+$/, "");

const beamStates: Record<string, ProviderState> = {
	PENDING: "QUEUED",
	RUNNING: "RUNNING",
	RETRY: "RUNNING",
	COMPLETE: "SUCCEEDED",
	CANCELLED: "CANCELLED",
	TIMEOUT: "FAILED",
	EXPIRED: "FAILED",
	ERROR: "FAILED",
	FAILED: "FAILED",
};

export const beamProvider: ComputeProvider = {
	id: "beam",
	name: "Beam",
	description: "Serverless task queues on Beam, deployed from the fossantir beam app.",
	credentials: [
		{ env: "FOSSANTIR_BEAM_TOKEN", ref: "beam api token" },
		{
			env: "FOSSANTIR_BEAM_SERVE_URL",
			ref: "the fossantir-serve endpoint url beam deploy prints",
			optional: true,
		},
	],
	gpus: ["A10G"],
	hourlyUsd: (resources) =>
		rate("beam")(resources.gpu ? { ...resources, gpu: { type: "A10G", count: 1 } } : resources),
	submit: async (job) => {
		const queue = job.resources.gpu
			? "fossantir-gpu"
			: job.runtime === "node"
				? "fossantir-node"
				: "fossantir-python";
		const body = (await requestJson("beam", `${beamQueueBase()}/${queue}`, {
			method: "POST",
			headers: { Authorization: `Bearer ${beamToken()}` },
			body: JSON.stringify(job),
		})) as { task_id?: string };
		if (!body.task_id) throw new Error("beam did not return a task id");
		return body.task_id;
	},
	status: async (handle) => {
		const auth = { Authorization: `Bearer ${beamToken()}` };
		const task = (await requestJson(
			"beam",
			`${beamApi()}/v2/task/${encodeURIComponent(handle)}/`,
			{ headers: auth },
		)) as { status?: string; outputs?: { name?: string; url?: string }[] };
		const state = beamStates[task.status ?? ""] ?? "RUNNING";
		if (state !== "SUCCEEDED") {
			const error =
				state === "FAILED" ? `beam task ended as ${task.status}` : undefined;
			return { state, error };
		}
		const output = task.outputs?.find((item) => item.name?.endsWith("result.json"));
		if (!output?.url) return { state: "FAILED", error: "beam task finished without a result.json output" };
		const result = (await requestJson("beam", output.url)) as RunnerResult;
		return {
			state: result.exitCode === 0 ? "SUCCEEDED" : "FAILED",
			result,
			error: result.error ?? undefined,
		};
	},
	cancel: async (handle) => {
		await requestJson("beam", `${beamApi()}/v2/task/cancel/`, {
			method: "DELETE",
			headers: { Authorization: `Bearer ${beamToken()}` },
			body: JSON.stringify({ task_ids: [handle] }),
		});
	},
	deployModel: async (versionRid, model, bundle) => {
		const url = env("FOSSANTIR_BEAM_SERVE_URL");
		if (!url)
			throw new Error("set FOSSANTIR_BEAM_SERVE_URL to the url beam deploy printed for fossantir-serve");
		await requestJson("beam", url, {
			method: "POST",
			headers: { Authorization: `Bearer ${beamToken()}` },
			body: JSON.stringify({ register: { modelVersionRid: versionRid, model, bundle } }),
		});
		return url;
	},
	invokeEndpoint: async (endpoint, payload) =>
		requestJson("beam", endpoint, {
			method: "POST",
			headers: { Authorization: `Bearer ${beamToken()}` },
			body: JSON.stringify(payload),
		}),
};

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { kvGet, kvWriter } from "../../db";
import { persistentMap } from "../persistent-state";
import { isTrainingRunner, setTrainingRunner, trainingRunner } from "../training-runner";
import { readFileSync, statSync } from "node:fs";
import { workerBundle } from "./bundle";
import { env } from "./http";
import { localProvider } from "./local";
import { beamProvider, modalProvider } from "./remote-providers";
import { blobPath, hasBlob, removeBlob, stageBytes, stageCopy } from "./staging";
import {
	type ComputeProvider,
	defaultResources,
	type JobSpec,
	type ProviderId,
	type ProviderInfo,
	type ProviderState,
	providerIds,
	type Resources,
	type RunnerResult,
	type WireJob,
	type Workload,
	workloads,
} from "./types";

export * from "./types";

const providers: Record<ProviderId, ComputeProvider> = {
	local: localProvider,
	modal: modalProvider,
	beam: beamProvider,
};

export const isProviderId = (value: unknown): value is ProviderId =>
	providerIds.includes(value as ProviderId);

export const isWorkload = (value: unknown): value is Workload =>
	workloads.includes(value as Workload);

export const providerOf = (id: ProviderId) => providers[id];

export const providerInfo = (id: ProviderId): ProviderInfo => {
	const provider = providers[id];
	const missing = provider.credentials
		.filter((item) => !item.optional && !env(item.env))
		.map((item) => item.env);
	return {
		id,
		name: provider.name,
		description: provider.description,
		configured: missing.length === 0,
		missing,
		credentials: provider.credentials.map(({ env: name, ref }) => ({ env: name, ref })),
		gpus: provider.gpus,
		endpoints: Boolean(provider.invokeEndpoint),
	};
};

type Settings = Record<Exclude<Workload, "training">, ProviderId>;
const settings: Settings = {
	transforms: "local",
	"batch-inference": "local",
	"live-serving": "local",
};
let loading: Promise<void> | undefined;

const load = () => {
	loading ??= kvGet<Partial<Settings>>("compute-providers", "settings")
		.then((stored) => {
			for (const [key, value] of Object.entries(stored ?? {}))
				if (key in settings && isProviderId(value)) settings[key as keyof Settings] = value;
		})
		.catch(() => {
			loading = undefined;
		});
	return loading;
};

const saveSettings = kvWriter("compute-providers", "settings", () => settings);

export const workloadProvider = async (workload: Workload): Promise<ProviderId> => {
	if (workload === "training") return trainingRunner();
	await load();
	return settings[workload];
};

export const computeSettings = async () => ({
	workloads: Object.fromEntries(
		await Promise.all(workloads.map(async (w) => [w, await workloadProvider(w)])),
	) as Record<Workload, ProviderId>,
	providers: providerIds.map(providerInfo),
});

export const setWorkloadProvider = async (workload: Workload, provider: ProviderId) => {
	if (workload === "training") {
		if (!isTrainingRunner(provider)) throw new Error(`${provider} cannot run training`);
		await setTrainingRunner(provider);
	} else {
		await load();
		settings[workload] = provider;
		await saveSettings();
	}
	return computeSettings();
};

export type ComputeJob = {
	id: string;
	label: string;
	workload: Workload;
	provider: ProviderId;
	handle: string | null;
	state: ProviderState;
	resources: Resources;
	createdAt: string;
	startedAt: string | null;
	finishedAt: string | null;
	exitCode: number | null;
	error: string | null;
	logs: string;
	seconds: number | null;
	estimatedCostUsd: number;
	outputs: string[];
	staged?: string[];
};

const archiveLimit = 300;
const logLimit = 20000;
const openStore = () => persistentMap<string, ComputeJob>("compute-providers", "jobs");
let store: ReturnType<typeof openStore> | undefined;
const jobsStore = () => {
	store ??= openStore().then((opened) => {
		recover(opened.map);
		return opened;
	});
	return store;
};
const results = new Map<string, RunnerResult>();
const watchers = new Map<string, Promise<ComputeJob>>();

const persist = async (job: ComputeJob) => {
	const { map, save } = await jobsStore();
	map.set(job.id, job);
	while (map.size > archiveLimit) {
		const [oldest] = map.keys();
		if (!oldest) break;
		map.delete(oldest);
		for (const path of Object.keys(results.get(oldest)?.outputs ?? {}))
			removeBlob(`${oldest}/out/${path}`);
		results.delete(oldest);
	}
	await save();
};

const terminal = (state: ProviderState) =>
	state === "SUCCEEDED" || state === "FAILED" || state === "CANCELLED";

const encode = (value: string | Uint8Array) =>
	Buffer.from(typeof value === "string" ? new TextEncoder().encode(value) : value).toString(
		"base64",
	);

const resourcesOf = (spec: JobSpec): Resources => ({
	...defaultResources,
	...spec.resources,
});

const inlineLimit = () => Number(env("FOSSANTIR_COMPUTE_INLINE_BYTES") ?? 8 * 1024 * 1024);

const pollMs = () => Number(env("FOSSANTIR_COMPUTE_POLL_MS") ?? 2000);

const costOf = (job: ComputeJob, seconds: number) =>
	(providers[job.provider].hourlyUsd(job.resources) * seconds) / 3600;

const watch = (job: ComputeJob) => {
	const provider = providers[job.provider];
	const started = Date.now();
	const loop = async (): Promise<ComputeJob> => {
		while (!terminal(job.state)) {
			await Bun.sleep(job.provider === "local" ? 20 : pollMs());
			if (terminal(job.state)) break;
			const status = await provider.status(job.handle as string).catch((error: unknown) => ({
				state: "RUNNING" as ProviderState,
				error: error instanceof Error ? error.message : String(error),
				transient: true,
			}));
			if (status.logs) job.logs = status.logs.slice(-logLimit);
			if (status.state === "RUNNING" && !job.startedAt) {
				job.startedAt = new Date().toISOString();
				await persist(job);
			}
			if (Date.now() - started > (job.resources.timeoutS + 600) * 1000) {
				await provider.cancel(job.handle as string).catch(() => undefined);
				Object.assign(job, { state: "FAILED", error: "the job ran past its timeout" });
				break;
			}
			if (!terminal(status.state)) continue;
			const result = "result" in status ? status.result : undefined;
			if (result) {
				results.set(job.id, result);
				job.exitCode = result.exitCode;
				job.seconds = result.seconds;
				job.outputs = Object.keys(result.outputs);
				job.logs = `${result.stdout}${result.stderr ? `\n${result.stderr}` : ""}`.slice(-logLimit);
			}
			job.state = status.state;
			job.error = status.error ?? null;
		}
		const seconds = job.seconds ?? (Date.now() - started) / 1000;
		job.estimatedCostUsd = costOf(job, seconds);
		job.finishedAt ??= new Date().toISOString();
		for (const key of job.staged ?? []) removeBlob(key);
		await persist(job);
		return job;
	};
	const running = loop().finally(() => watchers.delete(job.id));
	watchers.set(job.id, running);
	return running;
};

const recover = (map: Map<string, ComputeJob>) => {
	for (const job of map.values()) {
		if (terminal(job.state) || watchers.has(job.id)) continue;
		if (job.provider === "local" || !job.handle) {
			Object.assign(job, {
				state: "FAILED",
				error: "the server restarted while the job was in progress",
				finishedAt: new Date().toISOString(),
			});
			continue;
		}
		watch(job);
	}
};

export const submitJob = async (spec: JobSpec, providerId?: ProviderId) => {
	const id = providerId ?? (await workloadProvider(spec.workload));
	const provider = providers[id];
	const resources = resourcesOf(spec);
	if (resources.gpu && id !== "local" && !provider.gpus.includes(resources.gpu.type))
		throw new Error(
			`${provider.name} does not offer the ${resources.gpu.type} gpu, pick one of ${provider.gpus.join(", ")}`,
		);
	const info = providerInfo(id);
	if (!info.configured)
		throw new Error(
			`the ${provider.name} compute provider is not configured, set ${info.missing.join(", ")}`,
		);
	const jobId = crypto.randomUUID();
	const remote = id !== "local";
	const streaming = remote && Boolean(env("FOSSANTIR_PUBLIC_URL"));
	const files: Record<string, string> = {};
	const copies: Record<string, string> = {};
	const inputs = [...(spec.inputs ?? [])];
	const staged: string[] = [];
	for (const [path, value] of Object.entries(spec.files ?? {})) {
		const local = typeof value === "object" && "path" in value ? value.path : undefined;
		const size = local
			? statSync(local).size
			: typeof value === "string"
				? Buffer.byteLength(value)
				: (value as Uint8Array).byteLength;
		if (streaming && size > inlineLimit()) {
			const key = `${jobId}/in/${path}`;
			if (local) stageCopy(key, local);
			else stageBytes(key, value as string | Uint8Array);
			staged.push(key);
			inputs.push({ path, url: signedUrl(key, "GET", resources.timeoutS + 3600) });
			continue;
		}
		if (local && !remote) {
			copies[path] = local;
			continue;
		}
		files[path] = encode(local ? readFileSync(local) : (value as string | Uint8Array));
	}
	const outputs = (spec.outputs ?? []).map((output) =>
		streaming && !output.url
			? {
					path: output.path,
					url: signedUrl(`${jobId}/out/${output.path}`, "PUT", resources.timeoutS + 3600),
				}
			: output,
	);
	const wire: WireJob = {
		runtime: spec.runtime,
		command: spec.command,
		files,
		copies,
		requirements: spec.requirements ?? [],
		inputs,
		outputs,
		env: spec.env ?? {},
		timeoutS: resources.timeoutS,
		resources,
	};
	const job: ComputeJob = {
		id: jobId,
		label: spec.label,
		workload: spec.workload,
		provider: id,
		handle: null,
		state: "QUEUED",
		resources,
		createdAt: new Date().toISOString(),
		startedAt: null,
		finishedAt: null,
		exitCode: null,
		error: null,
		logs: "",
		seconds: null,
		estimatedCostUsd: 0,
		outputs: [],
		staged,
	};
	try {
		job.handle = await provider.submit(wire, job.id);
	} catch (error) {
		Object.assign(job, {
			state: "FAILED",
			error: error instanceof Error ? error.message : String(error),
			finishedAt: new Date().toISOString(),
		});
		await persist(job);
		return { job, done: Promise.resolve(job) };
	}
	await persist(job);
	return { job, done: watch(job) };
};

export const jobResult = (id: string) => results.get(id);

export const outputPath = (id: string, path: string) => {
	const output = results.get(id)?.outputs[path];
	if (!output?.uploaded) return undefined;
	const key = `${id}/out/${path}`;
	return hasBlob(key) ? blobPath(key) : undefined;
};

export const outputText = (id: string, path: string) => {
	const output = results.get(id)?.outputs[path];
	if (output?.base64) return Buffer.from(output.base64, "base64").toString("utf8");
	const file = outputPath(id, path);
	return file ? readFileSync(file, "utf8") : undefined;
};

export const releaseOutputs = (id: string) => {
	for (const [path, output] of Object.entries(results.get(id)?.outputs ?? {}))
		if (output.uploaded) removeBlob(`${id}/out/${path}`);
	results.delete(id);
};

export const runJob = async (spec: JobSpec, providerId?: ProviderId) => {
	const { done } = await submitJob(spec, providerId);
	const job = await done;
	if (job.state !== "SUCCEEDED")
		throw new Error(
			`the ${job.provider} job ${job.label} ${job.state === "CANCELLED" ? "was cancelled" : `failed: ${job.error ?? "no reason"}`}${job.logs ? `\n${job.logs.slice(-1500)}` : ""}`,
		);
	return job;
};

export const getJob = async (id: string) => (await jobsStore()).map.get(id);

export const listJobs = async () =>
	[...(await jobsStore()).map.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

export const cancelJob = async (id: string) => {
	const job = await getJob(id);
	if (!job || terminal(job.state)) return job;
	if (job.handle) await providers[job.provider].cancel(job.handle);
	Object.assign(job, {
		state: "CANCELLED",
		error: "cancelled by a user",
		finishedAt: new Date().toISOString(),
	});
	await persist(job);
	return job;
};

export const settleJob = (id: string) => watchers.get(id);

export const deployModelEndpoint = async (
	providerId: ProviderId,
	versionRid: string,
	model: unknown,
) => {
	const provider = providers[providerId];
	if (!provider.deployModel)
		throw new Error(`${provider.name} cannot host a live deployment endpoint`);
	const info = providerInfo(providerId);
	if (!info.configured)
		throw new Error(`the ${provider.name} compute provider is not configured, set ${info.missing.join(", ")}`);
	return provider.deployModel(versionRid, model, await workerBundle("serve-worker"));
};

const hostOf = (value: string | undefined) => {
	if (!value) return undefined;
	const parsed = URL.parse(value);
	return parsed?.protocol === "https:" ? parsed : undefined;
};

export const endpointInProviderScope = (providerId: ProviderId, url: string) => {
	const target = hostOf(url);
	if (!target || target.username || target.password) return false;
	if (providerId === "modal") {
		const base = hostOf(env("FOSSANTIR_MODAL_URL"));
		const workspace = base?.hostname.endsWith(".modal.run") ? base.hostname.split("--")[0] : undefined;
		return (
			Boolean(workspace) &&
			target.port === base?.port &&
			target.hostname.endsWith(".modal.run") &&
			target.hostname.split("--")[0] === workspace
		);
	}
	if (providerId === "beam") {
		const serve = hostOf(env("FOSSANTIR_BEAM_SERVE_URL"));
		return Boolean(serve) && serve?.origin === target.origin;
	}
	return false;
};

export const invokeEndpoint = async (
	providerId: ProviderId,
	url: string,
	payload: unknown,
) => {
	const provider = providers[providerId];
	if (!provider.invokeEndpoint)
		throw new Error(`${provider.name} cannot back a live deployment endpoint`);
	return provider.invokeEndpoint(url, payload);
};

const signingKey = env("FOSSANTIR_COMPUTE_SIGNING_KEY") ?? randomBytes(32).toString("hex");
const sign = (payload: string) =>
	createHmac("sha256", signingKey).update(payload).digest("base64url");

export const signedUrl = (
	key: string,
	method: "GET" | "PUT",
	ttlS = 3600,
	base = env("FOSSANTIR_PUBLIC_URL"),
) => {
	if (!base) throw new Error("set FOSSANTIR_PUBLIC_URL so remote jobs can reach fossantir");
	const payload = Buffer.from(
		JSON.stringify({ key, method, exp: Math.floor(Date.now() / 1000) + ttlS }),
	).toString("base64url");
	return `${base.replace(/\/+$/, "")}/compute/api/io/${payload}.${sign(payload)}`;
};

export const verifyToken = (token: string, method: string) => {
	const [payload, mac] = token.split(".");
	if (!payload || !mac) return undefined;
	const expected = Buffer.from(sign(payload));
	const given = Buffer.from(mac);
	if (expected.length !== given.length || !timingSafeEqual(expected, given)) return undefined;
	const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
		key: string;
		method: string;
		exp: number;
	};
	if (claims.method !== method || claims.exp < Date.now() / 1000) return undefined;
	return claims.key;
};

export { blobPath, hasBlob, removeBlob, stageBytes, stageStream } from "./staging";

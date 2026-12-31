import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recordMetricBatch } from "../services/foundry-telemetry-service";
import { issueModuleToken, moduleLoad, revokeModuleTokens } from "../services/interactive-module";
import {
	type ContainerSpec,
	dockerHostAlias,
	launchContainer,
	type LogLine,
	parseQuantity,
	persistentVolumeDir,
	type RunningContainer,
	runsDir,
	runtimeAvailable,
	runtimeKind,
} from "./container-runtime";

const tokenMountPath = "/etc/fossantir";

const moduleOrigin = () => {
	const origin = process.env.FOSSANTIR_MODULE_ORIGIN ?? `http://127.0.0.1:${process.env.PORT ?? 5173}`;
	return runtimeKind() === "docker"
		? origin.replace(/\/\/(127\.0\.0\.1|localhost|\[::1\])(?=[:/]|$)/, `//${dockerHostAlias}`)
		: origin;
};

const moduleEnvironment = (token: string) => {
	const base = `${moduleOrigin()}/interactive-module/api/internal-query`;
	return {
		GET_JOB_URI: `${base}/job`,
		POST_RESULT_URI: `${base}/results`,
		POST_SCHEMA_URI: `${base}/schemas`,
		MODULE_AUTH_TOKEN: `${tokenMountPath}/module-auth-token`,
		FOSSANTIR_MODULE_AUTH_TOKEN: token,
	};
};

export type PodContainer = {
	name: string;
	spec: ContainerSpec | null;
	limits: { cpuCores: number | null; memoryBytes: number | null };
	running: RunningContainer | null;
	waitingReason: string | null;
	waitingMessage: string | null;
	readinessProbe: ProbeSpec | null;
	livenessProbe: ProbeSpec | null;
	ready: boolean;
	restartCount: number;
	nextRestartAt: number | null;
	lastExitCode: number | null;
	lastReason: string | null;
	livenessFailures: number;
	probing: boolean;
	priorLogs: LogLine[];
};

export type ProbeSpec =
	| { type: "exec"; command: string[]; timeoutSeconds: number | null }
	| {
			type: "http";
			path: string;
			port: number;
			header: { name: string; value: string } | null;
			timeoutSeconds: number | null;
	  };

export type ScalingPlan = {
	minReplicas: number;
	maxReplicas: number;
	concurrencyLimit: number | null;
	scaleUpLoadThreshold: number | null;
	scaleDownLoadThreshold: number | null;
	scaleUpDelay: string | null;
	scaleDownDelay: string | null;
};

export type Pod = {
	id: string;
	podName: string;
	replicaId: string;
	appRid: string;
	telemetryRid: string;
	runRid: string;
	startedAt: string;
	dir: string;
	containers: PodContainer[];
};

const pods = new Map<string, Pod[]>();
const plans = new Map<
	string,
	{ plan: PodPlan; token: string; above: number | null; below: number | null; next: number }
>();

export const podsOf = (appRid: string) => pods.get(appRid) ?? [];

const containerState = (container: PodContainer) => {
	if (container.nextRestartAt !== null)
		return {
			state: "WAITING" as const,
			reason: "CrashLoopBackOff",
			message: `back-off restarting failed container ${container.name}, last exit code ${container.lastExitCode ?? "unknown"} (${container.lastReason ?? "Error"})`,
		};
	if (!container.running)
		return {
			state: "WAITING" as const,
			reason: container.waitingReason ?? "ContainerCreating",
			message: container.waitingMessage ?? "",
		};
	const state = container.running.state;
	if (state.phase === "RUNNING")
		return container.ready
			? { state: "RUNNING" as const, reason: "Started", message: "" }
			: {
					state: "RUNNING" as const,
					reason: "ContainersNotReady",
					message: "readiness probe has not passed yet",
				};
	return {
		state: "TERMINATED" as const,
		reason: state.reason,
		message: `container exited with code ${state.exitCode}`,
	};
};

export const podStatus = (pod: Pod) => {
	const containers = pod.containers.map((container) => ({
		containerName: container.name,
		ready: container.ready && container.running?.state.phase === "RUNNING",
		restartCount: container.restartCount,
		...containerState(container),
	}));
	const phase = containers.every((entry) => entry.state === "RUNNING" && entry.ready)
		? "RUNNING"
		: containers.some(
					(entry) =>
						entry.reason === "CrashLoopBackOff" ||
						(entry.state === "TERMINATED" && entry.reason !== "Completed"),
				)
			? "FAILED"
			: containers.every((entry) => entry.state === "TERMINATED")
				? "SUCCEEDED"
				: "PENDING";
	const unhealthy = containers.find((entry) => entry.state !== "RUNNING" || !entry.ready);
	return {
		phase,
		reason: unhealthy ? unhealthy.reason : "Running",
		message: unhealthy?.message ?? "",
		containers,
	};
};

export const podLogs = (pod: Pod, containerName?: string) =>
	pod.containers
		.filter((container) => !containerName || container.name === containerName)
		.flatMap((container) =>
			[...container.priorLogs, ...(container.running?.logs ?? [])].map((line) => ({
				containerName: container.name,
				replicaId: pod.replicaId,
				...line,
			})),
		)
		.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

export type VolumeSpec = {
	name: string;
	kind: "contentDirectory" | "persistentVolume" | "emptyDirectory";
	files: { fileName: string; plaintext: string }[];
};

export type ContainerPlan = {
	name: string;
	image: Uint8Array | null;
	unavailableReason: string | null;
	unavailableMessage: string | null;
	command: string[];
	arguments: string[];
	environment: Record<string, string>;
	mounts: { volumeName: string; mountPath: string }[];
	cpuRequest: string | null;
	cpuLimit: string | null;
	memoryRequest: string | null;
	memoryLimit: string | null;
	readinessProbe?: ProbeSpec | null;
	livenessProbe?: ProbeSpec | null;
};

export type PodPlan = {
	appRid: string;
	telemetryRid: string;
	runRid: string;
	replicas: number;
	scaling?: ScalingPlan;
	volumes: VolumeSpec[];
	containers: ContainerPlan[];
};

const escapes = (value: string) => ["", ".", ".."].includes(encodeURIComponent(value));

const volumeDir = (plan: PodPlan, podDir: string, volume: VolumeSpec) => {
	if (escapes(volume.name) || escapes(plan.appRid)) return undefined;
	if (volume.kind === "persistentVolume")
		return persistentVolumeDir(plan.appRid, volume.name);
	const dir = join(podDir, "volumes", encodeURIComponent(volume.name));
	mkdirSync(dir, { recursive: true });
	if (volume.kind === "contentDirectory")
		for (const file of volume.files) {
			if (file.fileName.includes("/") || file.fileName.includes("..")) continue;
			writeFileSync(join(dir, file.fileName), file.plaintext);
		}
	return dir;
};

let sampler: ReturnType<typeof setInterval> | null = null;

const gauge = (metric: string, tags: Record<string, string>, value: number) => ({
	metric,
	tags,
	update: { type: "gauge", gauge: { update: value } },
});

const sample = () => {
	for (const list of pods.values()) {
		const metrics: ReturnType<typeof gauge>[] = [];
		for (const pod of list)
			for (const container of pod.containers) {
				const tags = { pod: pod.podName, container: container.name };
				if (container.limits.cpuCores)
					metrics.push(
						gauge("kube_pod_container_resource_limits", { ...tags, resource: "cpu" }, container.limits.cpuCores),
					);
				if (container.limits.memoryBytes)
					metrics.push(
						gauge(
							"kube_pod_container_resource_limits",
							{ ...tags, resource: "memory" },
							container.limits.memoryBytes,
						),
					);
				metrics.push(
					gauge("kube_pod_container_status_restarts_total", tags, container.restartCount),
				);
				metrics.push(gauge("kube_pod_container_status_ready", tags, container.ready ? 1 : 0));
				if (!container.running) continue;
				const usage = container.running.sample();
				metrics.push(gauge("container_cpu_usage_seconds_total", tags, usage.cpuSeconds));
				metrics.push(gauge("container_memory_usage_bytes", tags, usage.memoryBytes));
				const state = container.running.state;
				if (state.phase === "TERMINATED" && state.reason !== "Completed")
					metrics.push(
						gauge("kube_pod_container_status_last_terminated_reason", { ...tags, reason: state.reason }, 1),
					);
			}
		if (metrics.length && list[0])
			recordMetricBatch(list[0].telemetryRid, { metrics, sessionTags: [] });
	}
};

const ensureSampler = () => {
	if (sampler || pods.size === 0) return;
	sampler = setInterval(() => {
		if (pods.size === 0) {
			if (sampler) clearInterval(sampler);
			sampler = null;
			return;
		}
		sample();
	}, 10000);
	sampler.unref?.();
};

export const sampleNow = sample;

const probePorts = (container: ContainerPlan) =>
	[container.readinessProbe, container.livenessProbe].flatMap((probe) =>
		probe?.type === "http" ? [probe.port] : [],
	);

const createPod = (plan: PodPlan, index: number, token: string) => {
	const replicaId = crypto.randomUUID();
	const podName = `compute-module-${index}-${replicaId}`;
	const dir = join(runsDir, encodeURIComponent(plan.runRid), podName);
	mkdirSync(dir, { recursive: true });
	const mountDirs = new Map<string, string>();
	for (const volume of plan.volumes) {
		const source = volumeDir(plan, dir, volume);
		if (source) mountDirs.set(volume.name, source);
	}
	const secrets = join(dir, "secrets");
	mkdirSync(secrets, { recursive: true });
	writeFileSync(join(secrets, "module-auth-token"), token);
	const pod: Pod = {
		id: replicaId,
		podName,
		replicaId,
		appRid: plan.appRid,
		telemetryRid: plan.telemetryRid,
		runRid: plan.runRid,
		startedAt: new Date().toISOString(),
		dir,
		containers: [],
	};
	for (const container of plan.containers) {
		const limits = {
			cpuCores: parseQuantity(container.cpuLimit ?? container.cpuRequest),
			memoryBytes: parseQuantity(container.memoryLimit ?? container.memoryRequest),
		};
		const entry: PodContainer = {
			name: container.name,
			spec: null,
			limits,
			running: null,
			waitingReason: container.unavailableReason,
			waitingMessage: container.unavailableMessage,
			readinessProbe: container.readinessProbe ?? null,
			livenessProbe: container.livenessProbe ?? null,
			ready: false,
			restartCount: 0,
			nextRestartAt: null,
			lastExitCode: null,
			lastReason: null,
			livenessFailures: 0,
			probing: false,
			priorLogs: [],
		};
		if (container.image && runtimeAvailable()) {
			const spec: ContainerSpec = {
				name: container.name,
				image: container.image,
				command: container.command,
				arguments: container.arguments,
				environment: {
					...container.environment,
					...moduleEnvironment(token),
					FOUNDRY_COMPUTE_MODULE_RID: plan.appRid,
					FOUNDRY_COMPUTE_MODULE_POD: podName,
				},
				mounts: [
					...container.mounts.flatMap((mount) => {
						const source = mountDirs.get(mount.volumeName);
						return source ? [{ source, mountPath: mount.mountPath }] : [];
					}),
					{ source: secrets, mountPath: tokenMountPath },
				],
				limits,
				probePorts: probePorts(container),
			};
			entry.spec = spec;
			try {
				entry.running = launchContainer(dir, podName, spec);
				entry.ready = !entry.readinessProbe;
			} catch (error) {
				entry.waitingReason = "CreateContainerError";
				entry.waitingMessage = error instanceof Error ? error.message : String(error);
			}
		} else if (!container.image) {
			entry.waitingReason ??= "ImagePullBackOff";
			entry.waitingMessage ??= "no image artifact found for this container";
		} else {
			entry.waitingReason = "RuntimeUnavailable";
			entry.waitingMessage = "the container runtime is turned off on this host";
		}
		pod.containers.push(entry);
	}
	return pod;
};

const removePod = (pod: Pod) => {
	for (const container of pod.containers) container.running?.stop();
	rmSync(pod.dir, { recursive: true, force: true });
};

const tickMs = () => Number(process.env.FOSSANTIR_POD_TICK_MS) || 1000;

const maxReplicas = () =>
	Math.max(1, Number(process.env.FOSSANTIR_MAX_APP_REPLICAS ?? 16) || 16);
const backoffBaseMs = () => Number(process.env.FOSSANTIR_RESTART_BACKOFF_MS) || 10000;
const priorLogLimit = 500;

export const parseDelay = (value: string | null | undefined, fallbackMs: number) => {
	if (!value) return fallbackMs;
	const trimmed = value.trim();
	if (/^[0-9.]+$/.test(trimmed)) return Number(trimmed) * 1000;
	const iso = /^PT?(?:([0-9.]+)H)?(?:([0-9.]+)M)?(?:([0-9.]+)S)?$/i.exec(trimmed);
	if (iso && (iso[1] || iso[2] || iso[3]))
		return (Number(iso[1] ?? 0) * 3600 + Number(iso[2] ?? 0) * 60 + Number(iso[3] ?? 0)) * 1000;
	const plain = /^([0-9.]+)\s*(ms|s|m|h)$/i.exec(trimmed);
	if (!plain) return fallbackMs;
	const units: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000 };
	return Number(plain[1]) * (units[(plain[2] ?? "s").toLowerCase()] ?? 1000);
};

const runProbe = async (running: RunningContainer, probe: ProbeSpec) => {
	const timeoutMs = (probe.timeoutSeconds ?? 1) * 1000;
	if (probe.type === "exec") return (await running.exec(probe.command, timeoutMs)) === 0;
	const host = running.httpHost(probe.port);
	if (!host) return true;
	try {
		const response = await fetch(`http://${host}${probe.path.startsWith("/") ? probe.path : `/${probe.path}`}`, {
			headers: probe.header ? { [probe.header.name]: probe.header.value } : {},
			signal: AbortSignal.timeout(timeoutMs),
		});
		return response.status >= 200 && response.status < 400;
	} catch {
		return false;
	}
};

const probeContainer = async (container: PodContainer) => {
	const running = container.running;
	if (!running || container.probing || running.state.phase !== "RUNNING") return;
	container.probing = true;
	try {
		if (container.readinessProbe) container.ready = await runProbe(running, container.readinessProbe);
		if (!container.livenessProbe) return;
		if (await runProbe(running, container.livenessProbe)) {
			container.livenessFailures = 0;
			return;
		}
		container.livenessFailures++;
		if (container.livenessFailures < 3 || container.running !== running) return;
		running.logs.push({
			timestamp: new Date().toISOString(),
			stream: "STDERR",
			message: `liveness probe failed ${container.livenessFailures} times, killing the container`,
		});
		running.stop();
		running.state = {
			phase: "TERMINATED",
			startedAt: running.state.startedAt,
			finishedAt: new Date().toISOString(),
			exitCode: 137,
			reason: "Unhealthy",
		};
		container.ready = false;
		container.lastExitCode = 137;
		container.lastReason = "Unhealthy";
		container.nextRestartAt = Date.now() + Math.min(backoffBaseMs() * 2 ** container.restartCount, 300000);
	} finally {
		container.probing = false;
	}
};

const superviseContainer = (pod: Pod, container: PodContainer, now: number) => {
	const running = container.running;
	if (!running || !container.spec) return;
	if (running.state.phase === "RUNNING") {
		void probeContainer(container);
		return;
	}
	container.ready = false;
	if (container.nextRestartAt === null) {
		container.lastExitCode = running.state.exitCode;
		container.lastReason = running.state.reason;
		container.nextRestartAt = now + Math.min(backoffBaseMs() * 2 ** container.restartCount, 300000);
		return;
	}
	if (now < container.nextRestartAt) return;
	container.priorLogs = [...container.priorLogs, ...running.logs].slice(-priorLogLimit);
	container.nextRestartAt = null;
	container.livenessFailures = 0;
	container.restartCount++;
	try {
		container.running = launchContainer(pod.dir, pod.podName, container.spec);
		container.ready = !container.readinessProbe;
	} catch (error) {
		container.running = null;
		container.waitingReason = "CreateContainerError";
		container.waitingMessage = error instanceof Error ? error.message : String(error);
	}
};

const autoscale = (appRid: string, now: number) => {
	const entry = plans.get(appRid);
	const list = pods.get(appRid);
	const scaling = entry?.plan.scaling;
	if (!entry || !list || !scaling) return;
	const ceiling = maxReplicas();
	const max = Math.min(ceiling, Math.max(scaling.maxReplicas, scaling.minReplicas, 1));
	const min = Math.max(1, Math.min(scaling.minReplicas, max));
	const perReplica = Math.max(1, scaling.concurrencyLimit ?? 1);
	const utilization = moduleLoad(appRid) / (list.length * perReplica);
	const up = scaling.scaleUpLoadThreshold ?? 0.75;
	const down = scaling.scaleDownLoadThreshold ?? 0.25;
	entry.above = utilization >= up ? (entry.above ?? now) : null;
	entry.below = utilization <= down ? (entry.below ?? now) : null;
	if (entry.above !== null && list.length < max && now - entry.above >= parseDelay(scaling.scaleUpDelay, 0)) {
		list.push(createPod(entry.plan, entry.next++, entry.token));
		entry.above = null;
		return;
	}
	if (entry.below !== null && list.length > min && now - entry.below >= parseDelay(scaling.scaleDownDelay, 60000)) {
		const removed = list.pop();
		if (removed) removePod(removed);
		entry.below = null;
	}
};

export const superviseNow = () => {
	const now = Date.now();
	for (const [appRid, list] of pods) {
		for (const pod of list) for (const container of pod.containers) superviseContainer(pod, container, now);
		autoscale(appRid, now);
	}
};

let supervisor: ReturnType<typeof setInterval> | null = null;

const ensureSupervisor = () => {
	if (supervisor) return;
	supervisor = setInterval(() => {
		if (pods.size > 0) return superviseNow();
		if (supervisor) clearInterval(supervisor);
		supervisor = null;
	}, tickMs());
	supervisor.unref?.();
};

export const startPods = (plan: PodPlan) => {
	stopPods(plan.appRid);
	const token = issueModuleToken(plan.appRid);
	const count = Math.min(
		maxReplicas(),
		Math.max(1, plan.scaling?.minReplicas ?? plan.replicas),
	);
	const list = Array.from({ length: count }, (_, index) => createPod(plan, index, token));
	pods.set(plan.appRid, list);
	plans.set(plan.appRid, { plan, token, above: null, below: null, next: count });
	ensureSampler();
	ensureSupervisor();
	sample();
	return list;
};

export const stopPods = (appRid: string) => {
	revokeModuleTokens(appRid);
	plans.delete(appRid);
	const list = pods.get(appRid);
	if (!list) return;
	for (const pod of list) removePod(pod);
	pods.delete(appRid);
};

export const stopAllPods = () => {
	for (const appRid of [...pods.keys()]) stopPods(appRid);
};

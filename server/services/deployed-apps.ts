import { kvGet, kvWriter } from "../db";
import { assertAccess, authorize, READ, WRITE } from "../lib/access";
import {
	type ContainerPlan,
	podLogs,
	podsOf,
	podStatus,
	sampleNow,
	startPods,
	stopPods,
} from "../lib/compute-module-pods";
import { runtimeAvailable } from "../lib/container-runtime";
import { currentUser } from "../lib/current-user";
import { byRid, connections, me, now, resources } from "../lib/store";
import { json, type Service } from "../router";
import { dockerImage } from "./artifacts";
import { dropMetrics } from "./foundry-telemetry-service";
import {
	awaitComputeModuleResult,
	cancelComputeModuleJob,
	computeModuleJobApp,
	computeModuleJobStatus,
	enqueueComputeModuleJob,
	getComputeModuleSchemas,
	readComputeModuleResult,
} from "./interactive-module";

type Quantity = { request: string; limit: string | null };

type ContainerResources = {
	cpu: Quantity | null;
	memory: Quantity | null;
	gpu: (Quantity & { vendor: string; type: string | null }) | null;
};

type Probe =
	| { type: "exec"; command: string[]; timeoutSeconds: number | null }
	| {
			type: "http";
			path: string;
			port: number;
			header: { name: string; value: string } | null;
			timeoutSeconds: number | null;
		};

type AdditionalConfig = {
	environmentVariables: { name: string; value: string }[];
	resources: ContainerResources;
	volumeMounts: { volumeName: string; mountPath: string }[];
	commands: string[];
	arguments: string[];
	sharedMemory: { limit: string } | null;
	readinessProbe: Probe | null;
	livenessProbe: Probe | null;
};

type Container = {
	name: string;
	image: {
		name: string;
		tag: string | null;
		digest: string | null;
		artifactsRepositoryRid: string | null;
	};
	telemetry: {
		logFormat: string;
		stdout: { includeStderr: boolean } | null;
		files: { directory: string; filePathPatterns: string[] } | null;
	};
	additionalConfig: AdditionalConfig;
};

type VolumeKind = "contentDirectory" | "persistentVolume" | "emptyDirectory";

type Volume = {
	name: string;
	kind: VolumeKind;
	storageSize: string | null;
	files: { fileName: string; plaintext: string }[];
};

type Aliased = { alias: string; input: Record<string, unknown> };

type TimeOfDay = { hour: number; minute: number };

type ReplicaOverride = {
	minReplicas: number;
	maxReplicas: number;
	days: string[];
	timeRange: {
		zoneId: string;
		startInclusive: TimeOfDay;
		endExclusive: TimeOfDay;
	};
};

type ScalingConfig = {
	minReplicas: number;
	maxReplicas: number;
	concurrencyLimit: number | null;
	scaleUpDelay: string | null;
	scaleDownDelay: string | null;
	scaleUpLoadThreshold: number | null;
	scaleDownLoadThreshold: number | null;
	timeBasedMinMaxReplicaOverrides: ReplicaOverride[];
};

type TerminationConfig = {
	moduleUnresponsiveTerminationThresholdMinutes: number;
	runningModuleUnresponsiveThresholdMinutes: number;
	runningModuleResponsivenessPeriodMinutes: number;
};

type ReplicaState = "ACTIVE" | "STARTING" | "STOPPING" | "FAILED" | "WARNING";

type HistoryEntry = {
	type: "start" | "stop" | "config";
	timestamp: string;
	userId: string;
	runRid: string | null;
	configId: string;
};

type Run = { rid: string; startedAt: string; stoppedAt: string | null };

type App = {
	rid: string;
	authMode: string;
	inputs: Aliased[];
	outputs: Aliased[];
	securityScopes: Aliased[];
	containers: Container[];
	volumes: Volume[];
	scalingConfig: ScalingConfig;
	terminationConfig: TerminationConfig | null;
	runtime: string;
	foundryDataAccess: boolean;
	expectedMaxResultSizeMb: number | null;
	forwarderResources: { cpu: Quantity; memory: Quantity } | null;
	ontologyRid: string | null;
	inboundTargetRid: string | null;
	foundryServiceAccess: string[];
	networkPolicies: string[];
	maxAllowedDurationMinutes: number | null;
	importedSources: string[];
	removedSources: string[];
	state: ReplicaState | null;
	currentRun: Run | null;
	runs: Run[];
	history: HistoryEntry[];
	devModeUntil: string | null;
	configVersion: number;
	clientId: string | null;
	createdAt: string;
};

const prefix = "/contour-backend-multiplexer/api";
const appRidPrefix = "ri.foundry.main.deployed-app.";
const legacyAppRidPrefix = "ri.deployed-apps.main.app.";
const stored = (await kvGet<App[]>("deployed-apps", "apps")) ?? [];
const migrated = stored.filter((app) => app.rid.startsWith(legacyAppRidPrefix));
for (const app of migrated) {
	const rid = appRidPrefix + app.rid.slice(legacyAppRidPrefix.length);
	const resource = byRid(app.rid);
	if (resource) resource.rid = rid;
	for (const child of resources)
		if (child.parent === app.rid) child.parent = rid;
	for (const entry of app.history)
		entry.configId = entry.configId.replace(app.rid, rid);
	app.rid = rid;
}
const apps = new Map<string, App>(stored.map((app) => [app.rid, app]));

const save = kvWriter("deployed-apps", "apps", () => [...apps.values()]);
if (migrated.length) void save();

export const authModes = [
	"NONE",
	"BUILD",
	"SECURE_BUILD",
	"THIRD_PARTY",
	"OUTBOUND",
	"SCOPED_USER_TOKEN",
	"INBOUND",
];

const MAX_REPLICAS = Math.max(
	1,
	Number(process.env.FOSSANTIR_MAX_APP_REPLICAS ?? 16) || 16,
);

const defaultScaling = (): ScalingConfig => ({
	minReplicas: 1,
	maxReplicas: 1,
	concurrencyLimit: null,
	scaleUpDelay: null,
	scaleDownDelay: null,
	scaleUpLoadThreshold: null,
	scaleDownLoadThreshold: null,
	timeBasedMinMaxReplicaOverrides: [],
});

export const defaultTermination = (): TerminationConfig => ({
	moduleUnresponsiveTerminationThresholdMinutes: 10,
	runningModuleUnresponsiveThresholdMinutes: 1,
	runningModuleResponsivenessPeriodMinutes: 3,
});

const conjureError = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Record<string, unknown> = {},
) =>
	json(
		{
			errorCode,
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const notFound = (rid: string) =>
	conjureError(404, "NOT_FOUND", "DeployedAppsService:ComputeModuleNotFound", {
		deployedAppRid: rid,
	});

const empty = () => new Response(null, { status: 204 });

const cid = (value: string) =>
	Buffer.from(`fossantir:deployed-app:${value}`).toString("base64");

const configId = (app: App) => `${app.rid}:config:${app.configVersion}`;

export const isDeployedApp = (rid: string) => apps.has(rid);

const inProject = (rid: string) => {
	const seen = new Set<string>();
	for (
		let node = byRid(rid);
		node && !seen.has(node.rid);
		node = node.parent ? byRid(node.parent) : undefined
	) {
		seen.add(node.rid);
		if (node.type === "compass-project") return true;
	}
	return false;
};

export const createDeployedApp = (name: string, parent: string) => {
	const stamp = now();
	const rid = `${appRidPrefix}${crypto.randomUUID()}`;
	const unique = name.trim();
	resources.push({
		rid,
		name: unique,
		type: "deployed-app",
		parent,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	apps.set(rid, {
		rid,
		authMode: "NONE",
		inputs: [],
		outputs: [],
		securityScopes: [],
		containers: [],
		volumes: [],
		scalingConfig: defaultScaling(),
		terminationConfig: null,
		runtime: "COMPUTE_MODULE_RUNTIME_V1",
		foundryDataAccess: false,
		expectedMaxResultSizeMb: null,
		forwarderResources: null,
		ontologyRid: null,
		inboundTargetRid: null,
		foundryServiceAccess: [],
		networkPolicies: [],
		maxAllowedDurationMinutes: null,
		importedSources: [],
		removedSources: [],
		state: null,
		currentRun: null,
		runs: [],
		history: [
			{
				type: "config",
				timestamp: stamp,
				userId: me.id,
				runRid: null,
				configId: `${rid}:config:1`,
			},
		],
		devModeUntil: null,
		configVersion: 1,
		clientId: null,
		createdAt: stamp,
	});
	void save();
	return rid;
};

const touch = (app: App) => {
	const resource = byRid(app.rid);
	if (resource) resource.updatedAt = now();
};

const recordConfig = (app: App) => {
	app.configVersion++;
	app.history.unshift({
		type: "config",
		timestamp: now(),
		userId: me.id,
		runRid: null,
		configId: configId(app),
	});
	touch(app);
};

const containerPlan = async (app: App): Promise<ContainerPlan[]> =>
	await Promise.all(
		app.containers.map(async (container) => {
			const repository = container.image.artifactsRepositoryRid;
			const reference = container.image.digest ?? container.image.tag;
			const image =
				repository && reference
					? ((await dockerImage(repository, container.image.name, reference)) ?? null)
					: null;
			const config = container.additionalConfig;
			return {
				name: container.name,
				image,
				unavailableReason: image
					? null
					: repository && reference
						? "ErrImagePull"
						: "InvalidImageName",
				unavailableMessage: image
					? null
					: repository && reference
						? `no docker artifact ${container.image.name}:${reference} in ${repository}`
						: "container has no image repository or tag",
				command: config.commands,
				arguments: config.arguments,
				environment: Object.fromEntries(
					config.environmentVariables.map((entry) => [entry.name, entry.value]),
				),
				mounts: config.volumeMounts,
				cpuRequest: config.resources.cpu?.request ?? null,
				cpuLimit: config.resources.cpu?.limit ?? null,
				memoryRequest: config.resources.memory?.request ?? null,
				memoryLimit: config.resources.memory?.limit ?? null,
				readinessProbe: config.readinessProbe,
				livenessProbe: config.livenessProbe,
			} satisfies ContainerPlan;
		}),
	);

export const startDeployedApp = async (rid: string) => {
	const app = apps.get(rid);
	if (!app) return undefined;
	if (app.state === "ACTIVE" || app.currentRun) return app;
	const run: Run = {
		rid: `ri.deployed-apps.main.run.${crypto.randomUUID()}`,
		startedAt: now(),
		stoppedAt: null,
	};
	app.currentRun = run;
	app.runs.unshift(run);
	app.state = "ACTIVE";
	startPods({
		appRid: app.rid,
		telemetryRid: `${app.rid}:container`,
		runRid: run.rid,
		replicas: app.scalingConfig.minReplicas,
		scaling: app.scalingConfig,
		volumes: app.volumes.map((volume) => ({
			name: volume.name,
			kind: volume.kind,
			files: volume.files,
		})),
		containers: await containerPlan(app),
	});
	app.history.unshift({
		type: "start",
		timestamp: run.startedAt,
		userId: me.id,
		runRid: run.rid,
		configId: configId(app),
	});
	touch(app);
	void save();
	return app;
};

export const stopDeployedApp = (rid: string) => {
	const app = apps.get(rid);
	if (!app) return undefined;
	const run = app.currentRun;
	if (run) {
		run.stoppedAt = now();
		app.history.unshift({
			type: "stop",
			timestamp: run.stoppedAt,
			userId: me.id,
			runRid: run.rid,
			configId: configId(app),
		});
	}
	stopPods(app.rid);
	dropMetrics(`${app.rid}:container`);
	app.currentRun = null;
	app.state = null;
	touch(app);
	void save();
	return app;
};

export const renameDeployedApp = (rid: string, name: string) => {
	const resource = byRid(rid);
	const trimmed = name.trim();
	if (!apps.has(rid) || !resource || !trimmed || trimmed.includes("/"))
		return undefined;
	const taken = resources.some(
		(other) =>
			other.rid !== rid &&
			other.parent === resource.parent &&
			other.name === trimmed,
	);
	if (taken) return undefined;
	resource.name = trimmed;
	resource.updatedAt = now();
	return resource;
};

const record = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

const text = (value: unknown) => (typeof value === "string" ? value : null);

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const number = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) ? value : null;

const quantity = (raw: unknown): Quantity | null => {
	const value = record(raw);
	const request = text(value.request) ?? number(value.request)?.toString();
	if (request === undefined || request === null) return null;
	const limit = text(value.limit) ?? number(value.limit)?.toString() ?? null;
	return { request, limit };
};

const normalizeResources = (raw: unknown): ContainerResources => {
	const empty: ContainerResources = { cpu: null, memory: null, gpu: null };
	if (Array.isArray(raw)) {
		for (const item of raw) {
			const entry = record(item);
			const kind = text(record(entry.resourceType).type);
			const parsed = quantity(entry);
			if (!parsed) continue;
			if (kind === "cpu") empty.cpu = parsed;
			if (kind === "memory") empty.memory = parsed;
			if (kind === "gpu") {
				const gpu = record(record(entry.resourceType).gpu);
				empty.gpu = {
					...parsed,
					vendor: text(gpu.vendor) ?? "NVIDIA",
					type: text(gpu.type),
				};
			}
		}
		return empty;
	}
	const value = record(raw);
	const gpu = quantity(value.gpuResource);
	return {
		cpu: quantity(value.cpuResource),
		memory: quantity(value.memoryResource),
		gpu: gpu
			? {
					...gpu,
					vendor: text(record(value.gpuResource).vendor) ?? "NVIDIA",
					type: text(record(value.gpuResource).type),
				}
			: null,
	};
};

const normalizeProbe = (raw: unknown): Probe | null => {
	const value = record(raw);
	const exec = record(value.execProbe ?? value);
	const http = record(value.httpProbe ?? value);
	if (Array.isArray(exec.command))
		return {
			type: "exec",
			command: exec.command.map(String),
			timeoutSeconds: number(exec.timeoutSeconds),
		};
	const port = number(http.port);
	if (port === null) return null;
	const header = record(http.header);
	return {
		type: "http",
		path: text(http.path) ?? "/",
		port,
		header:
			text(header.name) !== null
				? { name: String(header.name), value: text(header.value) ?? "" }
				: null,
		timeoutSeconds: number(http.timeoutSeconds),
	};
};

const normalizeAdditionalConfig = (raw: unknown): AdditionalConfig => {
	const value = record(raw);
	return {
		environmentVariables: list(value.env ?? value.environmentVariables).flatMap(
			(item) => {
				const entry = record(item);
				const name = text(entry.name);
				return name ? [{ name, value: text(entry.value) ?? "" }] : [];
			},
		),
		resources: normalizeResources(value.resources),
		volumeMounts: list(value.volumeMounts).flatMap((item) => {
			const entry = record(item);
			const volumeName = text(entry.volumeName);
			return volumeName
				? [{ volumeName, mountPath: text(entry.mountPath) ?? "/" }]
				: [];
		}),
		commands: list(value.commands).map(String),
		arguments: list(value.arguments).map(String),
		sharedMemory: text(record(value.sharedMemory).limit)
			? { limit: String(record(value.sharedMemory).limit) }
			: null,
		readinessProbe: normalizeProbe(value.kubernetesReadinessProbe),
		livenessProbe: normalizeProbe(value.kubernetesLivenessProbe),
	};
};

const normalizeContainer = (raw: unknown): Container => {
	const value = record(raw);
	const image = record(value.image);
	const version = record(image.tagOrVersion ?? image.tagOrDigest);
	const pull = record(image.imagePullMetadata);
	const artifacts = record(pull.foundryArtifacts);
	const telemetry = record(value.telemetry ?? value.telemetrySpec);
	const source = record(telemetry.logOutputSource);
	const format = record(telemetry.logFormat);
	return {
		name: text(value.name) ?? "container",
		image: {
			name: text(image.name) ?? "",
			tag:
				text(version.tag) ??
				(version.digest || version.type === "digest"
					? null
					: text(version.value)),
			digest:
				text(version.digest) ??
				(version.type === "digest" ? text(version.value) : null),
			artifactsRepositoryRid:
				text(pull.artifactsRepositoryRid) ??
				text(artifacts.artifactsRepositoryRid) ??
				text(artifacts.artifactsRepoRid),
		},
		telemetry: {
			logFormat:
				text(telemetry.logFormat) ??
				(text(format.type) === "sls"
					? "SLS"
					: text(format.type) === "plaintext"
						? "PLAINTEXT"
						: "SLS_OR_PLAINTEXT"),
			stdout: source.stdout
				? { includeStderr: record(source.stdout).includeStderr !== false }
				: source.files || source.logFiles
					? null
					: { includeStderr: true },
			files:
				source.files || source.logFiles
					? {
							directory:
								text(record(source.files ?? source.logFiles).directory) ??
								text(record(source.files ?? source.logFiles).directoryPath) ??
								"/",
							filePathPatterns: list(
								record(source.files ?? source.logFiles).filePathPatterns,
							).map(String),
						}
					: null,
		},
		additionalConfig: normalizeAdditionalConfig(value.additionalConfig),
	};
};

const normalizeVolume = (raw: unknown): Volume | undefined => {
	const value = record(raw);
	const name = text(value.name);
	if (!name) return undefined;
	const spec = record(value.type ?? value.volumeType);
	const kindFromType = text(spec.type);
	const typename = text(spec.__typename) ?? "";
	const persistent = record(spec.persistentVolume);
	const content = record(spec.contentDirectory);
	const kind: VolumeKind =
		kindFromType === "persistentVolume" || typename.endsWith("PersistentVolume")
			? "persistentVolume"
			: kindFromType === "emptyDirectory" || typename.endsWith("EmptyDirectory")
				? "emptyDirectory"
				: "contentDirectory";
	const files = Array.isArray(content.files)
		? content.files.flatMap((item) => {
				const entry = record(item);
				const fileName = text(entry.fileName);
				const body = record(entry.fileContent);
				return fileName
					? [{ fileName, plaintext: text(body.plaintext) ?? "" }]
					: [];
			})
		: Object.entries(record(content.files)).map(([fileName, body]) => ({
				fileName,
				plaintext: text(record(body).plaintext) ?? "",
			}));
	return {
		name,
		kind,
		storageSize:
			text(persistent.storageSize) ?? text(spec.storageSize) ?? null,
		files: kind === "contentDirectory" ? files : [],
	};
};

const aliased = (
	raw: unknown,
	key: "input" | "output",
): Aliased | undefined => {
	const value = record(raw);
	const nested = record(value.build2ResourceWithAlias ?? value);
	const body = record(nested[key] ?? nested.inputV3 ?? nested.outputV3);
	if (typeof nested.alias !== "string" || !Object.keys(body).length)
		return undefined;
	return { alias: nested.alias, input: body };
};

const timeOfDay = (raw: unknown, fallback: TimeOfDay): TimeOfDay => {
	const value = record(raw);
	return {
		hour: number(value.hour) ?? fallback.hour,
		minute: number(value.minute) ?? fallback.minute,
	};
};

const boundReplicas = (value: number) =>
	Math.min(MAX_REPLICAS, Math.max(0, Math.floor(Number.isFinite(value) ? value : 1)));

const normalizeOverride = (raw: unknown): ReplicaOverride | undefined => {
	const value = record(raw);
	const min = number(value.minReplicas);
	const max = number(value.maxReplicas);
	if (min === null || max === null) return undefined;
	const range = record(value.timeRange);
	return {
		minReplicas: boundReplicas(min),
		maxReplicas: boundReplicas(max),
		days: list(value.days).map(String),
		timeRange: {
			zoneId: text(range.zoneId) ?? "UTC",
			startInclusive: timeOfDay(range.startInclusive, { hour: 0, minute: 0 }),
			endExclusive: timeOfDay(range.endExclusive, { hour: 0, minute: 0 }),
		},
	};
};

const normalizeScaling = (
	raw: unknown,
	previous: ScalingConfig,
): ScalingConfig => {
	const value = record(raw);
	const pick = (key: string, fallback: number | null) =>
		number(value[key]) ?? fallback;
	const overrides =
		value.timeBasedMinMaxReplicaOverrides === undefined
			? previous.timeBasedMinMaxReplicaOverrides
			: list(
					record(value.timeBasedMinMaxReplicaOverrides).overrides ??
						value.timeBasedMinMaxReplicaOverrides,
				).flatMap((item) => {
					const parsed = normalizeOverride(item);
					return parsed ? [parsed] : [];
				});
	return {
		minReplicas: boundReplicas(pick("minReplicas", previous.minReplicas) ?? 1),
		maxReplicas: boundReplicas(pick("maxReplicas", previous.maxReplicas) ?? 1),
		concurrencyLimit: pick("concurrencyLimit", previous.concurrencyLimit),
		scaleUpDelay: text(value.scaleUpDelay) ?? previous.scaleUpDelay,
		scaleDownDelay: text(value.scaleDownDelay) ?? previous.scaleDownDelay,
		scaleUpLoadThreshold: pick(
			"scaleUpLoadThreshold",
			previous.scaleUpLoadThreshold,
		),
		scaleDownLoadThreshold: pick(
			"scaleDownLoadThreshold",
			previous.scaleDownLoadThreshold,
		),
		timeBasedMinMaxReplicaOverrides: overrides,
	};
};

const normalizeTermination = (raw: unknown): TerminationConfig | undefined => {
	const value = record(raw);
	const fallback = defaultTermination();
	const pick = (short: string, long: string) =>
		number(value[long]) ?? number(value[short]);
	const module = pick(
		"moduleUnresponsiveTerminationThreshold",
		"moduleUnresponsiveTerminationThresholdMinutes",
	);
	const running = pick(
		"runningModuleUnresponsiveThreshold",
		"runningModuleUnresponsiveThresholdMinutes",
	);
	const period = pick(
		"runningModuleResponsivenessPeriod",
		"runningModuleResponsivenessPeriodMinutes",
	);
	if (module === null && running === null && period === null) return undefined;
	return {
		moduleUnresponsiveTerminationThresholdMinutes:
			module ?? fallback.moduleUnresponsiveTerminationThresholdMinutes,
		runningModuleUnresponsiveThresholdMinutes:
			running ?? fallback.runningModuleUnresponsiveThresholdMinutes,
		runningModuleResponsivenessPeriodMinutes:
			period ?? fallback.runningModuleResponsivenessPeriodMinutes,
	};
};

const normalizeForwarder = (raw: unknown) => {
	const value = record(raw);
	if (Array.isArray(raw)) {
		const parsed = normalizeResources(raw);
		return parsed.cpu && parsed.memory
			? { cpu: parsed.cpu, memory: parsed.memory }
			: undefined;
	}
	const cpu = quantity(value.cpu);
	const memory = quantity(value.memory);
	return cpu && memory ? { cpu, memory } : undefined;
};

export type ConfigurationUpdate = {
	rid: string;
	authMode?: unknown;
	containers?: unknown;
	volumes?: unknown;
	inputsV2?: unknown;
	outputsV2?: unknown;
	securityScopes?: unknown;
	scalingConfig?: unknown;
	terminationConfig?: unknown;
	runtime?: unknown;
	foundryDataAccess?: unknown;
	expectedMaxResultSizeMb?: unknown;
	forwarderResources?: unknown;
	ontologyRid?: unknown;
	inboundTargetRid?: unknown;
	foundryServiceAccess?: unknown;
	networkPolicies?: unknown;
	maxAllowedDurationMinutes?: unknown;
};

export const updateConfiguration = (update: ConfigurationUpdate) => {
	const app = apps.get(update.rid);
	if (!app) return undefined;
	if (
		typeof update.authMode === "string" &&
		authModes.includes(update.authMode)
	)
		app.authMode = update.authMode;
	if (Array.isArray(update.containers))
		app.containers = update.containers.map(normalizeContainer);
	if (Array.isArray(update.volumes))
		app.volumes = update.volumes.flatMap((item) => {
			const parsed = normalizeVolume(item);
			return parsed ? [parsed] : [];
		});
	if (Array.isArray(update.inputsV2))
		app.inputs = update.inputsV2.flatMap((item) => {
			const parsed = aliased(item, "input");
			return parsed ? [parsed] : [];
		});
	if (Array.isArray(update.outputsV2))
		app.outputs = update.outputsV2.flatMap((item) => {
			const parsed = aliased(item, "output");
			return parsed ? [parsed] : [];
		});
	if (Array.isArray(update.securityScopes))
		app.securityScopes = update.securityScopes.flatMap((item) => {
			const parsed = aliased(item, "input");
			return parsed ? [parsed] : [];
		});
	if (update.scalingConfig)
		app.scalingConfig = normalizeScaling(
			update.scalingConfig,
			app.scalingConfig,
		);
	if (update.terminationConfig) {
		const parsed = normalizeTermination(update.terminationConfig);
		if (parsed) app.terminationConfig = parsed;
	}
	if (typeof update.runtime === "string") app.runtime = update.runtime;
	if (typeof update.foundryDataAccess === "boolean")
		app.foundryDataAccess = update.foundryDataAccess;
	if (update.expectedMaxResultSizeMb !== undefined)
		app.expectedMaxResultSizeMb = number(update.expectedMaxResultSizeMb);
	if (update.forwarderResources !== undefined) {
		const parsed = normalizeForwarder(update.forwarderResources);
		if (parsed) app.forwarderResources = parsed;
	}
	if (update.ontologyRid !== undefined)
		app.ontologyRid = text(update.ontologyRid);
	if (update.inboundTargetRid !== undefined)
		app.inboundTargetRid = text(update.inboundTargetRid);
	if (Array.isArray(update.foundryServiceAccess))
		app.foundryServiceAccess = update.foundryServiceAccess.map(String);
	if (Array.isArray(update.networkPolicies))
		app.networkPolicies = update.networkPolicies.map(String);
	if (update.maxAllowedDurationMinutes !== undefined)
		app.maxAllowedDurationMinutes = number(update.maxAllowedDurationMinutes);
	recordConfig(app);
	void save();
	return app;
};

export const modifySourceImports = (
	rid: string,
	add: string[],
	remove: string[],
) => {
	const app = apps.get(rid);
	if (!app) return undefined;
	app.importedSources = [
		...new Set([
			...app.importedSources.filter((source) => !remove.includes(source)),
			...add,
		]),
	];
	app.removedSources = [
		...new Set([
			...app.removedSources.filter((source) => !add.includes(source)),
			...remove,
		]),
	];
	recordConfig(app);
	void save();
	return app;
};

const sourceView = (rid: string) => {
	const connection = connections.find((entry) => entry.rid === rid);
	const resource = byRid(rid);
	return {
		__typename: "MagritteSource",
		rid,
		_id: cid(`MagritteSource:${rid}`),
		apiName: connection?.name?.replace(/\W+/g, "_").toLowerCase() ?? rid,
		name: connection?.name ?? resource?.name ?? rid,
		type: connection?.type ?? "REST",
		metadata: {
			__typename: "ResourceMetadata",
			rid,
			name: connection?.name ?? resource?.name ?? rid,
			trashedStatus: "NOT_TRASHED",
			_id: cid(`ResourceMetadata:${rid}`),
		},
	};
};

const externalSources = (app: App) =>
	[...app.importedSources, ...app.removedSources].map((rid) => ({
		__typename: "DeployedApplicationExternalSource",
		_id: cid(`ExternalSource:${app.rid}:${rid}`),
		externalSourceRid: rid,
		imported: app.importedSources.includes(rid),
		externalSourceV2: sourceView(rid),
	}));

const resourceRef = (rid: string, typename = "Resource") => ({
	__typename: typename,
	rid,
	_id: cid(`${typename}:${rid}`),
});

const artifactsRepositoryRef = (rid: string | null) => {
	if (!rid) return null;
	const resource = byRid(rid);
	return {
		...resourceRef(rid, "LocalArtifactsRepository"),
		resourceMetadata: {
			__typename: "ResourceMetadata",
			rid,
			name: resource?.name ?? rid,
			_id: cid(`ResourceMetadata:${rid}`),
		},
		backingRepositoryRids: [],
		backingRepositories: [],
		permissions: { canManage: !!resource, canImport: !!resource },
	};
};

const branchNode = (
	value: Record<string, unknown>,
	typename: string,
	idPrefix: string,
) => {
	const rid = String(value.rid ?? "");
	const name = String(value.branchName ?? "master");
	return {
		__typename: typename,
		name,
		_id: cid(`${idPrefix}:${rid}:${name}`),
		resource: resourceRef(rid),
		datasetBranchV2: {
			__typename: "CatalogBranch",
			name,
			rid,
			resource: resourceRef(rid),
			_id: cid(`CatalogBranch:${rid}:${name}`),
		},
	};
};

const typeRef = (value: Record<string, unknown>, typename: string) => {
	const rid = String(value.rid ?? "");
	const ontologyRid = String(value.ontologyRid ?? "");
	const branchRid = String(value.branchRid ?? "");
	return {
		__typename: typename,
		_id: cid(`${typename}:${rid}:${branchRid}`),
		ontologyBranch: {
			__typename: "OntologyBranch",
			datasourceBranchName: null,
			ontology: {
				__typename: "Ontology",
				rid: ontologyRid,
				branch: { __typename: "OntologyBranch", rid: branchRid },
			},
		},
		latest: {
			__typename:
				typename === "ObjectTypeBranch"
					? "ObjectTypeVersion"
					: "LinkTypeVersion",
			_id: cid(`${typename}Version:${rid}`),
			displayName: rid,
			objectType: { __typename: "ObjectType", rid },
			linkType: { __typename: "LinkType", rid },
			definition: null,
		},
	};
};

const graphqlInput = (item: Aliased, key: "inputV3" | "outputV3") => {
	const body = item.input;
	const value =
		record(body.catalogBranch).rid !== undefined
			? branchNode(record(body.catalogBranch), "CatalogBranch", "CatalogBranch")
			: record(body.catalogDataset).rid !== undefined
				? branchNode(
						record(body.catalogDataset),
						"CatalogBranch",
						"CatalogBranch",
					)
				: record(body.stream).rid !== undefined
					? branchNode(record(body.stream), "Stream", "Stream")
					: record(body.mediaSetBranch).rid !== undefined
						? branchNode(
								record(body.mediaSetBranch),
								"MediaSetBranch",
								"MediaSetBranch",
							)
						: record(body.mediaSet).rid !== undefined
							? branchNode(
									record(body.mediaSet),
									"MediaSetBranch",
									"MediaSetBranch",
								)
							: record(body.objectTypeBranch).rid !== undefined
								? typeRef(record(body.objectTypeBranch), "ObjectTypeBranch")
								: record(body.linkTypeBranch).rid !== undefined
									? typeRef(record(body.linkTypeBranch), "LinkTypeBranch")
									: null;
	return {
		__typename:
			key === "inputV3"
				? "DeployedApplicationComputationInputWithAlias"
				: "DeployedApplicationComputationOutputWithAlias",
		alias: item.alias,
		[key]: value,
	};
};

const graphqlProbe = (probe: Probe | null) => {
	if (!probe) return null;
	if (probe.type === "exec")
		return {
			__typename: "ContainerizedApplicationExecProbe",
			command: probe.command,
			timeoutSeconds: probe.timeoutSeconds,
		};
	return {
		__typename: "ContainerizedApplicationHttpProbe",
		path: probe.path,
		port: probe.port,
		header: probe.header
			? {
					__typename: "ContainerizedApplicationHttpProbeHeader",
					...probe.header,
				}
			: null,
		timeoutSeconds: probe.timeoutSeconds,
	};
};

const graphqlAdditionalConfig = (config: AdditionalConfig) => ({
	__typename: "ContainerizedApplicationContainerAdditionalConfig",
	environmentVariables: config.environmentVariables.map((entry) => ({
		__typename: "ContainerizedApplicationContainerEnvironmentVariable",
		...entry,
	})),
	resources: {
		__typename: "ContainerizedApplicationContainerResources",
		cpuResource: config.resources.cpu
			? {
					__typename: "ContainerizedApplicationContainerResource",
					...config.resources.cpu,
				}
			: null,
		memoryResource: config.resources.memory
			? {
					__typename: "ContainerizedApplicationContainerResource",
					...config.resources.memory,
				}
			: null,
		gpuResource: config.resources.gpu
			? {
					__typename: "ContainerizedApplicationContainerGpuResource",
					...config.resources.gpu,
				}
			: null,
	},
	volumeMounts: config.volumeMounts.map((mount) => ({
		__typename: "ContainerizedApplicationContainerVolumeMount",
		...mount,
	})),
	arguments: config.arguments,
	commands: config.commands,
	sharedMemory: config.sharedMemory
		? {
				__typename: "ContainerizedApplicationContainerSharedMemory",
				...config.sharedMemory,
			}
		: null,
	kubernetesReadinessProbe: graphqlProbe(config.readinessProbe),
	kubernetesLivenessProbe: graphqlProbe(config.livenessProbe),
});

const graphqlContainer = (container: Container) => ({
	__typename: "ContainerizedApplicationContainer",
	name: container.name,
	image: {
		__typename: "ContainerizedApplicationContainerImage",
		name: container.image.name,
		tagOrDigest: container.image.digest
			? {
					__typename:
						"ContainerizedApplicationContainerImageTagOrDigest_Digest",
					value: container.image.digest,
				}
			: {
					__typename: "ContainerizedApplicationContainerImageTagOrDigest_Tag",
					value: container.image.tag ?? "latest",
				},
		imagePullMetadata: {
			__typename:
				"ContainerizedApplicationContainerImagePullMetadata_FoundryArtifacts",
			artifactsRepositoryRid: container.image.artifactsRepositoryRid,
			artifactsRepositoryV2: artifactsRepositoryRef(
				container.image.artifactsRepositoryRid,
			),
		},
	},
	additionalConfig: graphqlAdditionalConfig(container.additionalConfig),
	telemetry: {
		__typename: "ContainerizedApplicationContainerTelemetry",
		logFormat: container.telemetry.logFormat,
		logOutputSource: container.telemetry.files
			? {
					__typename: "ContainerizedApplicationContainerTelemetryOutput_Files",
					...container.telemetry.files,
				}
			: {
					__typename: "ContainerizedApplicationContainerTelemetryOutput_Stdout",
					includeStderr: container.telemetry.stdout?.includeStderr ?? true,
				},
	},
});

const graphqlVolume = (volume: Volume) => ({
	__typename: "ContainerizedApplicationVolume",
	name: volume.name,
	volumeType:
		volume.kind === "persistentVolume"
			? {
					__typename: "ContainerizedApplicationVolumeType_PersistentVolume",
					storageSize: volume.storageSize,
				}
			: volume.kind === "emptyDirectory"
				? {
						__typename: "ContainerizedApplicationVolumeType_EmptyDirectory",
					}
				: {
						__typename:
							"ContainerizedApplicationVolumeType_ContentDirectory",
						files: volume.files.map((file) => ({
							__typename: "ContainerizedApplicationVolumeFile",
							fileName: file.fileName,
							fileContent: {
								__typename:
									"ContainerizedApplicationVolume_FileContentPlaintext",
								plaintext: file.plaintext,
							},
						})),
					},
});

const replicaStateOf = (phase: string): ReplicaState =>
	phase === "RUNNING"
		? "ACTIVE"
		: phase === "PENDING"
			? "STARTING"
			: phase === "FAILED"
				? "FAILED"
				: "WARNING";

const containerImages = (app: App) =>
	app.containers.map((container) => ({
		__typename: "DeployedApplicationImage",
		_id: cid(`Image:${app.rid}:${container.name}`),
		name: container.image.name,
		tagOrDigest: container.image.digest
			? {
					__typename: "ContainerizedApplicationContainerImageTagOrDigest_Digest",
					value: container.image.digest,
				}
			: {
					__typename: "ContainerizedApplicationContainerImageTagOrDigest_Tag",
					value: container.image.tag ?? "latest",
				},
	}));

const containerStatuses = (app: App) =>
	podsOf(app.rid).flatMap((pod) =>
		podStatus(pod).containers.map((entry) => ({
			__typename: "DeployedApplicationContainerStatus",
			_id: cid(`ContainerStatus:${pod.podName}:${entry.containerName}`),
			containerName: entry.containerName,
			state: entry.state,
			reason: entry.reason,
			message: entry.message,
		})),
	);

const replicaViews = (app: App) =>
	podsOf(app.rid).map((pod) => {
		const status = podStatus(pod);
		return {
			__typename: "DeployedApplicationReplica",
			_id: cid(`Replica:${pod.podName}`),
			id: pod.replicaId,
			state: {
				__typename: "DeployedApplicationReplicaState",
				state: replicaStateOf(status.phase),
				reason: status.reason,
				message: status.message,
				computeServiceReplicaId: pod.replicaId,
				computeServicePodId: pod.podName,
			},
		};
	});

export const moduleDiagnostics = (app: App) => {
	const list = podsOf(app.rid);
	if (list.length === 0)
		return {
			replicaPhase: app.state ? "PENDING" : "NOT_RUNNING",
			reason: app.state ? "ContainerCreating" : "Stopped",
			message: app.state ? "" : "the module is not running",
			replicas: [],
			containerStatuses: [],
		};
	const statuses = list.map(podStatus);
	const unhealthy = statuses.find((status) => status.phase !== "RUNNING");
	return {
		replicaPhase: (unhealthy ?? statuses[0]).phase,
		reason: (unhealthy ?? statuses[0]).reason,
		message: (unhealthy ?? statuses[0]).message,
		replicas: replicaViews(app),
		containerStatuses: containerStatuses(app),
	};
};

const replicaSet = (app: App) => {
	if (!app.state) return null;
	const replicas = replicaViews(app);
	const total = replicas.length || app.scalingConfig.minReplicas;
	const responsive = replicas.length
		? replicas.filter((replica) => replica.state.state === "ACTIVE").length
		: app.state === "ACTIVE"
			? total
			: 0;
	return {
		__typename: "DeployedApplicationReplicaSet",
		_id: cid(`ReplicaSet:${app.rid}:${app.currentRun?.rid ?? "none"}`),
		state: app.state,
		images: containerImages(app),
		replicas,
		totalReplicas: total,
		responsiveReplicas: responsive,
		configId: configId(app),
	};
};

const jobReport = (app: App) =>
	app.currentRun
		? {
				__typename: "JobReport",
				rid: app.currentRun.rid,
				_id: cid(`JobReport:${app.currentRun.rid}`),
				status: "RUNNING",
				startedAt: app.currentRun.startedAt,
				runs: [app.currentRun, ...app.runs.filter((run) => !run.stoppedAt)]
					.slice(0, 1)
					.map((run) => ({
						__typename: "JobRun",
						rid: run.rid,
						_id: cid(`JobRun:${run.rid}`),
						telemetrySession: {
							__typename: "TelemetrySession",
							id: `${run.rid}:session`,
							_id: cid(`TelemetrySession:${run.rid}`),
							container: {
								__typename: "Container",
								rid: `${app.rid}:container`,
								_id: cid(`Container:${app.rid}`),
							},
						},
					})),
			}
		: null;

export const deployedAppModule = (appRid: string, moduleId: string) => {
	const app = apps.get(appRid);
	if (!app) return null;
	const pod = podsOf(appRid).find((entry) => entry.replicaId === moduleId);
	if (!pod) return null;
	const status = podStatus(pod);
	return {
		__typename: "DeployedApplicationModule",
		_id: cid(`Module:${pod.podName}`),
		id: moduleId,
		branch: {
			__typename: "DeployedApplicationBranch",
			name: "master",
			_id: cid(`Branch:${appRid}`),
		},
		state: replicaStateOf(status.phase),
		reason: status.reason,
		moduleDiagnosticInfo: {
			__typename: "DeployedApplicationModuleDiagnosticInfo",
			_id: cid(`ModuleDiagnosticInfo:${pod.podName}`),
			replicaPhase: status.phase,
			reason: status.reason,
			message: status.message,
			containerStatuses: status.containers.map((entry) => ({
				__typename: "DeployedApplicationContainerStatus",
				_id: cid(`ContainerStatus:${pod.podName}:${entry.containerName}`),
				containerName: entry.containerName,
				state: entry.state,
				reason: entry.reason,
				message: entry.message,
			})),
		},
	};
};

const branchView = (app: App) => {
	const set = replicaSet(app);
	return {
		__typename: "DeployedApplicationBranch",
		_id: cid(`Branch:${app.rid}`),
		appRid: app.rid,
		name: "master",
		status: set
			? {
					__typename: "DeployedApplicationBranchStatus",
					_id: cid(`BranchStatus:${app.rid}:${app.state}`),
					jobReport: jobReport(app),
					currentReplicaSet: set,
					targetReplicaSet: null,
					devModeConfig: app.devModeUntil
						? { automaticUpgradesUntil: app.devModeUntil }
						: null,
				}
			: null,
	};
};

const historyView = (app: App, pageSize: number, pageToken: number) => {
	const slice = app.history.slice(pageToken, pageToken + pageSize);
	const next = pageToken + pageSize;
	return {
		__typename: "DeployedApplicationHistoryPage",
		history: slice.map((entry) => ({
			__typename: "DeployedApplicationTimelineEntry",
			timestamp: entry.timestamp,
			user: {
				__typename: "User",
				id: entry.userId,
				_id: cid(`User:${entry.userId}`),
			},
			event:
				entry.type === "start"
					? {
							__typename: "DeployedApplicationRunStartEvent",
							startingConfigId: entry.configId,
						}
					: entry.type === "stop"
						? {
								__typename: "DeployedApplicationRunStopEvent",
								run: entry.runRid
									? {
											__typename: "JobRun",
											rid: entry.runRid,
											_id: cid(`JobRun:${entry.runRid}`),
										}
									: null,
							}
						: {
								__typename: "DeployedApplicationConfigUpdateEvent",
								configId: entry.configId,
								configuredParams: {
									__typename: "DeployedApplicationConfiguredParams",
									runtimeParams: runtimeParameters(app),
									computationParams: computationParameters(app),
								},
							},
		})),
		nextPageToken: next < app.history.length ? next : null,
	};
};

const computationParameters = (app: App) => ({
	__typename: "DeployedApplicationComputationParamsV1",
	runtime: app.runtime,
	authMode: app.authMode,
	foundryDataAccess: app.foundryDataAccess,
	expectedMaxResultSizeMb: app.expectedMaxResultSizeMb,
	forwarderResources: app.forwarderResources
		? {
				__typename: "ContainerizedApplicationForwarderResources",
				cpu: {
					__typename: "ContainerizedApplicationContainerResource",
					...app.forwarderResources.cpu,
				},
				memory: {
					__typename: "ContainerizedApplicationContainerResource",
					...app.forwarderResources.memory,
				},
			}
		: null,
	inputs: app.inputs.map((item) => graphqlInput(item, "inputV3")),
	outputs: app.outputs.map((item) => graphqlInput(item, "outputV3")),
	securityScopes: app.securityScopes.map((item) =>
		graphqlInput(item, "inputV3"),
	),
	ontology: app.ontologyRid
		? {
				__typename: "Ontology",
				rid: app.ontologyRid,
				_id: cid(`Ontology:${app.ontologyRid}`),
			}
		: null,
	externalSources: externalSources(app).filter((source) => source.imported),
	inboundMessageListenerTarget: app.inboundTargetRid
		? resourceRef(app.inboundTargetRid)
		: null,
	foundryContainerizedApplication: {
		__typename: "FoundryContainerizedApplication",
		containers: app.containers.map(graphqlContainer),
		volumes: app.volumes.map(graphqlVolume),
	},
});

const runtimeParameters = (app: App) => ({
	__typename: "DeployedApplicationRuntimeParamsV1",
	scalingConfig: {
		__typename: "DeployedApplicationScalingConfig",
		minReplicas: app.scalingConfig.minReplicas,
		maxReplicas: app.scalingConfig.maxReplicas,
		concurrencyLimit: app.scalingConfig.concurrencyLimit,
		scaleDownLoadThreshold: app.scalingConfig.scaleDownLoadThreshold,
		scaleDownDelay: app.scalingConfig.scaleDownDelay,
		scaleUpLoadThreshold: app.scalingConfig.scaleUpLoadThreshold,
		scaleUpDelay: app.scalingConfig.scaleUpDelay,
		timeBasedMinMaxReplicaOverrides: app.scalingConfig
			.timeBasedMinMaxReplicaOverrides.length
			? {
					__typename: "DeployedApplicationTimeBasedMinMaxReplicaOverrides",
					overrides: app.scalingConfig.timeBasedMinMaxReplicaOverrides.map(
						(override) => ({
							__typename: "DeployedApplicationTimeBasedMinMaxReplicaOverride",
							minReplicas: override.minReplicas,
							maxReplicas: override.maxReplicas,
							days: override.days,
							timeRange: {
								__typename: "DeployedApplicationTimeRange",
								zoneId: override.timeRange.zoneId,
								startInclusive: {
									__typename: "DeployedApplicationTimeOfDay",
									...override.timeRange.startInclusive,
								},
								endExclusive: {
									__typename: "DeployedApplicationTimeOfDay",
									...override.timeRange.endExclusive,
								},
							},
						}),
					),
				}
			: null,
	},
	maxAllowedDurationMinutes: app.maxAllowedDurationMinutes,
	backendGroupTerminationConfig: app.terminationConfig
		? {
				__typename: "DeployedApplicationBackendGroupTerminationConfig",
				...app.terminationConfig,
			}
		: null,
	foundryServiceAccess: app.foundryServiceAccess,
	networkEgressPolicies: app.networkPolicies.map((rid) => ({
		__typename: "NetworkEgressPolicy",
		rid,
		_id: cid(`NetworkEgressPolicy:${rid}`),
	})),
});

export const deployedAppGraphql = (rid: string) => {
	const app = apps.get(rid);
	if (!app) return null;
	const branch = branchView(app);
	return {
		__typename: "DeployedApplication",
		rid,
		_id: cid(`DeployedApplication:${rid}`),
		metadata: { __typename: "ResourceMetadata", rid },
		computationParameters: computationParameters(app),
		runtimeParameters: runtimeParameters(app),
		externalSources: externalSources(app),
		oauthClient: app.clientId
			? {
					__typename: "OAuthClient",
					id: app.clientId,
					_id: cid(`OAuthClient:${app.clientId}`),
				}
			: null,
		hasOauthClient: app.clientId !== null,
		resourceProfiles: [],
		availableAuthModes: authModes,
		defaultBranch: branch,
		branch,
		functions: [],
		jobSpec: app.containers.length
			? {
					__typename: "JobSpec",
					rid: `ri.foundry.main.jobspec.${rid.split(".").pop()}`,
					_id: cid(`JobSpec:${rid}`),
				}
			: null,
		history: historyView(app, 25, 0),
	};
};

const pageSizeOf = (value: unknown, fallback: number) =>
	Math.min(200, Math.max(1, Number(value) || fallback));

export const deployedAppResolvers = {
	updateDeployedApplicationConfiguration: (args: Record<string, unknown>) => {
		const app = updateConfiguration(args as ConfigurationUpdate);
		return app ? deployedAppGraphql(app.rid) : null;
	},
	modifyDeployedApplicationMagritteSourceImports: (
		args: Record<string, unknown>,
	) => {
		const app = modifySourceImports(
			String(args.deployedApplicationRid ?? ""),
			list(args.magritteSourcesToImport).map(String),
			list(args.magritteSourcesToRemoveImportOf).map(String),
		);
		return app ? deployedAppGraphql(app.rid) : null;
	},
};

export const deployedAppHistory = (
	rid: string,
	args: Record<string, unknown>,
) => {
	const app = apps.get(rid);
	if (!app) return null;
	return historyView(
		app,
		pageSizeOf(args.pageSize, 25),
		Math.max(0, Number(args.pageToken) || 0),
	);
};

const wireResource = (value: Quantity, type: string, extra = {}) => ({
	request: value.request,
	limit: value.limit ?? undefined,
	resourceType: { type, [type]: extra },
});

const wireProbe = (probe: Probe | null) => {
	if (!probe) return undefined;
	if (probe.type === "exec")
		return {
			type: "execProbe",
			execProbe: {
				command: probe.command,
				timeoutSeconds: probe.timeoutSeconds ?? undefined,
			},
		};
	return {
		type: "httpProbe",
		httpProbe: {
			path: probe.path,
			port: probe.port,
			header: probe.header ?? undefined,
			timeoutSeconds: probe.timeoutSeconds ?? undefined,
		},
	};
};

const wireContainer = (container: Container) => {
	const config = container.additionalConfig;
	const resources = [
		config.resources.cpu && wireResource(config.resources.cpu, "cpu"),
		config.resources.memory && wireResource(config.resources.memory, "memory"),
		config.resources.gpu &&
			wireResource(config.resources.gpu, "gpu", {
				vendor: config.resources.gpu.vendor,
				type: config.resources.gpu.type ?? undefined,
			}),
	].filter((item) => item !== null && item !== undefined);
	return {
		name: container.name,
		image: {
			name: container.image.name,
			tagOrDigest: container.image.digest
				? { type: "digest", digest: container.image.digest }
				: { type: "tag", tag: container.image.tag ?? "latest" },
			imagePullMetadata: {
				type: "foundryArtifacts",
				foundryArtifacts: {
					artifactsRepoRid: container.image.artifactsRepositoryRid,
				},
			},
		},
		additionalConfig: {
			env: config.environmentVariables,
			resources,
			volumeMounts: config.volumeMounts,
			commands: config.commands,
			arguments: config.arguments,
			sharedMemory: config.sharedMemory ?? undefined,
			kubernetesReadinessProbe: wireProbe(config.readinessProbe),
			kubernetesLivenessProbe: wireProbe(config.livenessProbe),
		},
		telemetrySpec: {
			logFormat: {
				type:
					container.telemetry.logFormat === "SLS"
						? "sls"
						: container.telemetry.logFormat === "PLAINTEXT"
							? "plaintext"
							: "slsOrPlaintext",
			},
			logOutputSource: container.telemetry.files
				? {
						type: "logFiles",
						logFiles: {
							directoryPath: container.telemetry.files.directory,
							filePathPatterns: container.telemetry.files.filePathPatterns,
						},
					}
				: {
						type: "stdout",
						stdout: {
							includeStderr: container.telemetry.stdout?.includeStderr ?? true,
						},
					},
		},
		validation: {},
	};
};

const wireVolume = (volume: Volume) => ({
	name: volume.name,
	type:
		volume.kind === "persistentVolume"
			? {
					type: "persistentVolume",
					persistentVolume: { storageSize: volume.storageSize },
				}
			: volume.kind === "emptyDirectory"
				? { type: "emptyDirectory", emptyDirectory: {} }
				: {
						type: "contentDirectory",
						contentDirectory: {
							files: Object.fromEntries(
								volume.files.map((file) => [
									file.fileName,
									{ type: "plaintext", plaintext: file.plaintext },
								]),
							),
						},
					},
	validation: {},
});

const restConfig = (app: App) => ({
	rid: app.rid,
	computationParameters: {
		type: "computationParamsV1",
		computationParamsV1: {
			runtime: app.runtime,
			authMode: app.authMode,
			foundryDataAccess: app.foundryDataAccess,
			expectedMaxResultSizeMb: app.expectedMaxResultSizeMb ?? undefined,
			computeModuleInputs: [],
			computeModuleOutputs: [],
			internalImages: [],
			computeModuleInputsV2: app.inputs,
			computeModuleOutputsV2: app.outputs,
			inputs: app.inputs,
			outputs: app.outputs,
			securityScopes: app.securityScopes,
			externalSources: app.importedSources,
			telemetrySessionTags: [],
			ontologyRid: app.ontologyRid ?? undefined,
			target: app.inboundTargetRid ?? undefined,
			forwarderSidecarResources: app.forwarderResources
				? {
						cpu: wireResource(app.forwarderResources.cpu, "cpu"),
						memory: wireResource(app.forwarderResources.memory, "memory"),
					}
				: undefined,
			foundryContainerizedApplication: {
				containers: app.containers.map(wireContainer),
				volumes: app.volumes.map(wireVolume),
			},
			containers: app.containers.map(wireContainer),
			volumes: app.volumes.map(wireVolume),
			serverEndpointsSpec: { specFileContents: [] },
		},
	},
	runtimeParameters: {
		type: "runtimeParamsV1",
		runtimeParamsV1: {
			scalingConfig: {
				minReplicas: app.scalingConfig.minReplicas,
				maxReplicas: app.scalingConfig.maxReplicas,
				concurrencyLimit: app.scalingConfig.concurrencyLimit,
				scaleUpDelay: app.scalingConfig.scaleUpDelay ?? undefined,
				scaleDownDelay: app.scalingConfig.scaleDownDelay ?? undefined,
				scaleUpLoadThreshold:
					app.scalingConfig.scaleUpLoadThreshold ?? undefined,
				scaleDownLoadThreshold:
					app.scalingConfig.scaleDownLoadThreshold ?? undefined,
				timeBasedMinMaxReplicaOverrides:
					app.scalingConfig.timeBasedMinMaxReplicaOverrides,
			},
			maxAllowedDurationMinutes: app.maxAllowedDurationMinutes,
			backendGroupTerminationConfig: app.terminationConfig
				? {
						moduleUnresponsiveTerminationThreshold:
							app.terminationConfig
								.moduleUnresponsiveTerminationThresholdMinutes,
						runningModuleUnresponsiveThreshold:
							app.terminationConfig.runningModuleUnresponsiveThresholdMinutes,
						runningModuleResponsivenessPeriod:
							app.terminationConfig.runningModuleResponsivenessPeriodMinutes,
					}
				: undefined,
			foundryServiceAccess: app.foundryServiceAccess,
			networkPolicies: app.networkPolicies,
		},
	},
});

const applyRestUpdate = (app: App, body: Record<string, unknown>) => {
	const computation = record(body.computationParameters);
	const v1 = record(computation.computationParamsV1 ?? computation);
	const containerized = record(v1.foundryContainerizedApplication);
	const runtime = record(body.runtimeParameters);
	const runtimeV1 = record(
		runtime.runtimeParamsV1 ??
			runtime.deploymentBasedRuntimeParamsV1 ??
			runtime,
	);
	const containers = containerized.containers ?? v1.containers;
	const volumes = containerized.volumes ?? v1.volumes;
	const inputs = v1.computeModuleInputsV2 ?? v1.inputs;
	const outputs = v1.computeModuleOutputsV2 ?? v1.outputs;
	updateConfiguration({
		rid: app.rid,
		authMode: v1.authMode,
		runtime: v1.runtime,
		foundryDataAccess: v1.foundryDataAccess,
		expectedMaxResultSizeMb: v1.expectedMaxResultSizeMb,
		forwarderResources: v1.forwarderSidecarResources,
		ontologyRid: v1.ontologyRid,
		inboundTargetRid: v1.target,
		containers: Array.isArray(containers) ? containers : undefined,
		volumes: Array.isArray(volumes) ? volumes : undefined,
		inputsV2: Array.isArray(inputs) ? inputs : undefined,
		outputsV2: Array.isArray(outputs) ? outputs : undefined,
		securityScopes: Array.isArray(v1.securityScopes)
			? v1.securityScopes
			: undefined,
		scalingConfig: runtimeV1.scalingConfig,
		terminationConfig: runtimeV1.backendGroupTerminationConfig,
		foundryServiceAccess: runtimeV1.foundryServiceAccess,
		networkPolicies: runtimeV1.networkPolicies,
		maxAllowedDurationMinutes: runtimeV1.maxAllowedDurationMinutes,
	});
	void save();
};

const legacyList = () =>
	[...apps.values()].map((app) => {
		const resource = byRid(app.rid);
		return {
			rid: app.rid,
			name: resource?.name ?? "",
			description: resource?.description ?? null,
			createdBy: resource?.createdBy ?? me.id,
			createdAt: app.createdAt,
			updatedAt: resource?.updatedAt ?? app.createdAt,
		};
	});

const assertJobAccess = async (jobId: string, operation: typeof READ | typeof WRITE) => {
	const appRid = computeModuleJobApp(jobId);
	if (appRid) await assertAccess(appRid, operation);
};

const svc: Service = {
	name: "deployedAppsApi",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice(prefix.length);

		if (rest === "/deployedApplications" && method === "GET")
			return json({ deployedApplications: legacyList(), nextPageToken: null });
		const legacy = /^\/deployedApplications\/([^/]+)$/.exec(rest)?.[1];
		if (legacy && method === "GET") {
			const found = legacyList().find((app) => app.rid === legacy);
			return found ? json(found) : notFound(legacy);
		}

		if (rest === "/module-group-multiplexer/schemas" && method === "GET")
			return json(getComputeModuleSchemas(url.searchParams.get("rid") ?? ""));

		if (
			(rest === "/module-group-multiplexer/jobs" ||
				rest === "/module-group-multiplexer/deployed-apps/jobs") &&
			method === "POST"
		) {
			const req = record(await body());
			const target = text(req.deployedAppRid) ?? text(req.computeModuleRid) ?? text(req.rid);
			const app = target ? apps.get(target) : undefined;
			if (!target || !app) return notFound(target ?? "");
			await assertAccess(app.rid, WRITE);
			const jobId = enqueueComputeModuleJob(
				text(req.queryType) ?? text(req.functionName) ?? "",
				req.query ?? req.parameters ?? {},
				{ appRid: app.rid },
			);
			return json({ id: jobId });
		}

		if ((rest === "/module-group-multiplexer/jobs" || rest === "/module-group-multiplexer/jobs/v3") && method === "DELETE") {
			const req = record(await body());
			const jobId = text(req.id) ?? text(req.jobId) ?? "";
			await assertJobAccess(jobId, WRITE);
			return cancelComputeModuleJob(jobId) ? empty() : conjureError(404, "NOT_FOUND", "ModuleGroupMultiplexing:JobNotFound", { jobId });
		}

		const jobMatch = /^\/module-group-multiplexer\/jobs\/([^/]+)(?:\/(status|result|soft-cancel))?$/.exec(rest);
		if (jobMatch) {
			const jobId = decodeURIComponent(jobMatch[1]);
			const action = jobMatch[2] ?? "cancel";
			await assertJobAccess(jobId, method === "GET" ? READ : WRITE);
			if (action === "status" && method === "GET") {
				const status = computeModuleJobStatus(jobId);
				if (!status) return conjureError(404, "NOT_FOUND", "ModuleGroupMultiplexing:JobNotFound", { jobId });
				const type = status === "QUEUED" ? "queued" : status === "RUNNING" ? "inProgress" : status === "SUCCEEDED" ? "succeeded" : "canceled";
				return json({ type, [type]: {} });
			}
			if (action === "result" && method === "GET") {
				const result = readComputeModuleResult(jobId);
				if (!result) return conjureError(404, "NOT_FOUND", "ModuleGroupMultiplexing:JobResultNotFound", { jobId });
				return new Response(result.rawBody, { headers: { "content-type": result.contentType } });
			}
			if ((action === "soft-cancel" && method === "PUT") || (action === "cancel" && method === "DELETE")) {
				return cancelComputeModuleJob(jobId) ? empty() : conjureError(404, "NOT_FOUND", "ModuleGroupMultiplexing:JobNotFound", { jobId });
			}
		}

		if (/^\/module-group-multiplexer\/jobs\/(status|result)\/v[23]$/.test(rest) && method === "PUT") {
			const req = record(await body());
			const jobId = text(req.id) ?? text(req.jobId) ?? "";
			await assertJobAccess(jobId, READ);
			if (rest.includes("/status/")) {
				const status = computeModuleJobStatus(jobId);
				if (!status) return conjureError(404, "NOT_FOUND", "ModuleGroupMultiplexing:JobNotFound", { jobId });
				const type = status === "QUEUED" ? "queued" : status === "RUNNING" ? "inProgress" : status === "SUCCEEDED" ? "succeeded" : "canceled";
				return json({ type, [type]: {} });
			}
			const result = readComputeModuleResult(jobId);
			if (!result) return conjureError(404, "NOT_FOUND", "ModuleGroupMultiplexing:JobResultNotFound", { jobId });
			return new Response(result.rawBody, { headers: { "content-type": result.contentType } });
		}

		if (
			(rest === "/module-group-multiplexer/deployed-apps/jobs/execute" ||
				rest === "/module-group-multiplexer/compute-modules/jobs/execute") &&
			method === "POST"
		) {
			const req = record(await body());
			const target = text(req.deployedAppRid) ?? text(req.computeModuleRid) ?? text(req.rid);
			const app = target ? apps.get(target) : undefined;
			if (!target || !app) return notFound(target ?? "");
			await assertAccess(app.rid, WRITE);
			if (!app.currentRun || podsOf(app.rid).length === 0)
				return conjureError(409, "CONFLICT", "ModuleGroupMultiplexing:ComputeModuleNotRunning", {
					deployedAppRid: app.rid,
				});
			const queryType = text(req.queryType) ?? text(req.functionName) ?? "";
			const jobId = enqueueComputeModuleJob(queryType, req.query ?? req.parameters ?? {}, {
				appRid: app.rid,
			});
			const timeout = Math.min(Math.max(Number(req.timeoutMillis) || 60000, 100), 300000);
			const result = await awaitComputeModuleResult(jobId, timeout);
			if (!result)
				return conjureError(504, "TIMEOUT", "ModuleGroupMultiplexing:JobTimedOut", {
					jobId,
					deployedAppRid: app.rid,
				});
			return new Response(result.rawBody, {
				headers: { "content-type": result.contentType, "x-compute-module-job-id": jobId },
			});
		}

		if (rest === "/deployed-apps" && method === "POST") {
			const req = record(await body());
			const name = text(req.displayName)?.trim();
			if (!name)
				return conjureError(
					400,
					"INVALID_ARGUMENT",
					"Default:InvalidArgument",
					{
						displayName: "required",
					},
				);
			const parent = text(req.parentFolderRid);
			if (!parent || !byRid(parent))
				return conjureError(404, "NOT_FOUND", "Compass:NotFound", {
					rid: parent,
				});
			if (!inProject(parent))
				return conjureError(
					400,
					"INVALID_ARGUMENT",
					"Default:InvalidArgument",
					{ parentFolderRid: parent },
				);
			if (
				resources.some(
					(other) => other.parent === parent && other.name === name,
				)
			)
				return conjureError(
					409,
					"CONFLICT",
					"Compass:DuplicateName",
					{ name },
				);
			return json({ deployedAppRid: createDeployedApp(name, parent) });
		}

		if (rest === "/deployed-apps/bulk" && method === "PUT") {
			const req = record(await body());
			const rids = list(req.deployedAppRids ?? req.rids).map(String);
			const readable: string[] = [];
			for (const rid of rids) if ((await authorize(rid, READ)).allowed) readable.push(rid);
			return json(
				readable.flatMap((rid) => {
					const app = apps.get(rid);
					return app ? [restConfig(app)] : [];
				}),
			);
		}

		if (rest === "/deployed-apps/bulk/telemetry-info" && method === "PUT") {
			const req = record(await body());
			const readable = new Set<string>();
			for (const raw of list(req.deployedAppIdentifiers)) {
				const rid = String(record(raw).deployedAppRid ?? "");
				if ((await authorize(rid, READ)).allowed) readable.add(rid);
			}
			return json(list(req.deployedAppIdentifiers).flatMap((raw) => {
				const identifier = record(raw);
				const app = apps.get(String(identifier.deployedAppRid ?? ""));
				if (!app?.currentRun || !readable.has(app.rid)) return [];
				return [{ deployedAppIdentifier: identifier, telemetryInfo: {
					sessionId: `${app.currentRun.rid}:session`,
					containerRid: `${app.rid}:container`,
				} }];
			}));
		}

		if (rest === "/deployed-apps/bulk/update" && method === "PUT") {
			const req = record(await body());
			for (const update of list(req.updates)) {
				const target = String(record(update).deployedAppRid ?? "");
				if (apps.has(target)) await assertAccess(target, WRITE);
			}
			for (const update of list(req.updates)) {
				const entry = record(update);
				const app = apps.get(String(entry.deployedAppRid ?? ""));
				if (app) applyRestUpdate(app, record(entry.deployedApp ?? entry));
			}
			return empty();
		}

		if (rest === "/deployed-apps/running-paginated" && method === "POST") {
			const req = record(await body());
			const size = pageSizeOf(req.pageSize, 50);
			const offset = Math.max(0, Number(req.pageToken) || 0);
			const running = [...apps.values()].filter((app) => app.currentRun);
			const next = offset + size;
			return json({
				deployedApps: running
					.slice(offset, next)
					.map((app) => ({ deployedAppRid: app.rid })),
				nextPageToken: next < running.length ? String(next) : null,
			});
		}

		if (rest === "/deployed-apps/source-change" && method === "PUT") {
			const req = record(await body());
			const rid = text(req.deployedAppRid) ?? text(req.rid);
			const app = rid ? apps.get(rid) : undefined;
			if (!app) return notFound(rid ?? "");
			await assertAccess(app.rid, WRITE);
			recordConfig(app);
			await save();
			return empty();
		}

		const match =
			/^\/deployed-apps\/([^/]+)(?:\/(.*))?$/.exec(rest) ?? undefined;
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		const tail = match[2] ?? "";
		const app = apps.get(rid);

		if (!tail && method === "GET")
			return app ? json(restConfig(app)) : notFound(rid);
		if (tail === "v2" && method === "GET")
			return app ? json(restConfig(app)) : notFound(rid);
		if (!tail && method === "PUT") {
			if (!app) return notFound(rid);
			applyRestUpdate(app, record(await body()));
			return empty();
		}
		if (tail === "start" && method === "POST")
			return (await startDeployedApp(rid)) ? empty() : notFound(rid);
		if (tail === "stop" && method === "POST")
			return stopDeployedApp(rid) ? empty() : notFound(rid);
		if (!app) return notFound(rid);

		if (/^[^/]+\/status$/.test(tail) && method === "GET") {
			const set = replicaSet(app);
			const view = set
				? { state: set.state, totalReplicas: set.totalReplicas }
				: { totalReplicas: 0 };
			return json({ currentReplicaSet: view, targetReplicaSet: null });
		}
		const diagnostics = /^[^/]+\/([^/]+)\/diagnostics$/.exec(tail);
		if (diagnostics && method === "GET") {
			sampleNow();
			const moduleId = decodeURIComponent(diagnostics[1]);
			const info = moduleDiagnostics(app);
			const wanted = podsOf(app.rid).filter(
				(pod) =>
					moduleId === "all" ||
					pod.replicaId === moduleId ||
					pod.podName === moduleId,
			);
			const selected = wanted.length ? wanted : podsOf(app.rid);
			return json({
				moduleId,
				branch: "master",
				runtimeAvailable: runtimeAvailable(),
				replicaPhase: info.replicaPhase,
				reason: info.reason,
				message: info.message,
				containerStatuses: selected.flatMap((pod) =>
					podStatus(pod).containers.map((entry) => ({
						computeServicePodId: pod.podName,
						containerName: entry.containerName,
						state: entry.state,
						reason: entry.reason,
						message: entry.message,
					})),
				),
				replicas: selected.map((pod) => {
					const status = podStatus(pod);
					return {
						id: pod.replicaId,
						startedAt: pod.startedAt,
						state: {
							state: replicaStateOf(status.phase),
							reason: status.reason,
							message: status.message,
							computeServiceReplicaId: pod.replicaId,
							computeServicePodId: pod.podName,
						},
					};
				}),
				logs: selected.flatMap((pod) => podLogs(pod)),
			});
		}
		if (tail === "deployed-app-run-status" && method === "GET")
			return json({
				status: !app.currentRun
					? "STOPPED"
					: podsOf(app.rid).some((pod) => podStatus(pod).phase === "FAILED")
						? "FAILED"
						: "RUNNING",
				runRid: app.currentRun?.rid ?? null,
			});
		if (tail === "allowed-auth-modes" && method === "GET")
			return json(authModes.filter((mode) => currentUser().isAdmin || mode !== "SECURE_BUILD"));
		if (tail === "resource-profiles" && method === "GET")
			return json(app.containers.map((container) => ({
				containerName: container.name,
				resources: container.additionalConfig.resources,
			})));
		if (/^client-id(\/v2)?$/.test(tail) && method === "GET")
			return app.clientId
				? json({ clientId: app.clientId })
				: conjureError(404, "NOT_FOUND", "DeployedAppsService:ResourceNotConfigured", { deployedAppRid: rid });
		if (tail === "permissions" && method === "POST") {
			const req = record(await body());
			app.clientId = text(req.clientId) ?? app.clientId ?? crypto.randomUUID();
			touch(app);
			await save();
			return json({ clientId: app.clientId });
		}
		if (/^[^/]+\/function-schemas$/.test(tail) && method === "GET")
			return json(getComputeModuleSchemas(app.rid));
		if (/^[^/]+\/candidate-backends$/.test(tail) && method === "GET")
			return json(app.containers.map((container) => ({
				containerName: container.name,
				runtime: app.runtime,
				available: runtimeAvailable(),
			})));
		if (/^[^/]+\/deployment-connection-info$/.test(tail) && method === "GET")
			return json({ connectionInfo: app.containers.map((container) => ({
				containerName: container.name,
				image: container.image.name,
				runRid: app.currentRun?.rid ?? null,
			})) });
		if (/^[^/]+\/dev-mode$/.test(tail) && method === "PUT") {
			const req = record(await body());
			app.devModeUntil = text(req.automaticUpgradesUntil);
			await save();
			return empty();
		}
		if (/^[^/]+\/history$/.test(tail) && method === "POST") {
			const req = record(await body());
			const view = historyView(
				app,
				pageSizeOf(req.pageSize, 25),
				Math.max(0, Number(req.pageToken) || 0),
			);
			return json({
				history: view.history.map((entry) => ({
					timestamp: entry.timestamp,
					userId: entry.user.id,
					type: entry.event.__typename,
				})),
				nextPageToken: view.nextPageToken,
			});
		}
		const replicaHistory = /^[^/]+\/replica-history\/([^/]+)$/.exec(tail);
		if (replicaHistory && method === "POST") {
			const runRid = decodeURIComponent(replicaHistory[1]);
			return json({
				replicas: podsOf(app.rid)
					.filter((pod) => pod.runRid === runRid)
					.map((pod) => {
						const status = podStatus(pod);
						return {
							id: pod.replicaId,
							computeServicePodId: pod.podName,
							startedAt: pod.startedAt,
							state: replicaStateOf(status.phase),
							reason: status.reason,
							message: status.message,
						};
					}),
				nextPageToken: null,
			});
		}

		return undefined;
	},
};

export default svc;

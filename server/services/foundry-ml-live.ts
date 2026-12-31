import {
	conflict,
	endpointNotFound,
	invalidArgument,
	resourceNotFound,
} from "../lib/conjure";
import {
	deployModelEndpoint,
	endpointInProviderScope,
	invokeEndpoint,
	isProviderId,
	type ProviderId,
	providerInfo,
	workloadProvider,
} from "../lib/compute";
import { persistentMap } from "../lib/persistent-state";
import { registerSourceFunction } from "./function-registry";
import { type Ctx, json, type Service } from "../router";
import models, { trainedArtifactOf } from "./models";

type Status = "AVAILABLE" | "SCALING" | "STOPPED";

type InputField = { name: string; type: "DOUBLE" };

type Metrics = {
	requestCount: number;
	rowCount: number;
	errorCount: number;
	lastRequestAt: string | null;
	latencies: number[];
};

type LiveDeployment = {
	liveDeploymentRid: string;
	modelRid: string;
	modelVersionRid: string | null;
	name: string;
	status: Status;
	replicas: number;
	scalingUntil: number;
	task: string | null;
	target: string | null;
	inputSchema: InputField[] | null;
	createdAt: string;
	updatedAt: string;
	metrics: Metrics;
	backend?: Backend | null;
	conjure?: {
		parentRid: string;
		modelBranch: string;
		runtimeConfiguration: Record<string, unknown>;
		metadata: Record<string, unknown>;
		ontologyRid?: string;
		codegenApiName?: string;
		function?: { functionRid: string; functionVersion: string; isRowWise: boolean; ontologyBinding?: string };
		generation: number;
		events: { eventId: string; timestamp: string; type: string; modelVersionRid: string | null }[];
	};
};

type Backend = { provider: ProviderId; url: string };

type ResolvedVersion = {
	rid: string;
	task: string;
	target: string;
	features: string[];
};

type RowFailure = { rowIndex: number; field: string; message: string };

const prefix = "/foundry-ml-live/api";
const scalingMillis = 250;
const maxReplicas = 32;
const maxLatencySamples = 500;
const persisted = await persistentMap<string, LiveDeployment>(
	"foundry-ml-live",
	"deployments",
);
const deployments = persisted.map;
export const liveDeployment = (rid: string) => deployments.get(rid);
export const listLiveDeployments = () => [...deployments.values()];
export const deploymentForModel = (modelRid: string) =>
	[...deployments.values()].filter((item) => item.modelRid === modelRid).at(-1);
const rid = () => `ri.foundry-ml-live.main.deployment.${crypto.randomUUID()}`;
const stamp = () => new Date().toISOString();
const notFound = (liveDeploymentRid: string) =>
	resourceNotFound("Default:NotFound", { liveDeploymentRid });

export const statusOf = (deployment: LiveDeployment): Status => {
	if (deployment.status !== "SCALING") return deployment.status;
	return Date.now() >= deployment.scalingUntil ? "AVAILABLE" : "SCALING";
};

const view = (deployment: LiveDeployment) => {
	const status = statusOf(deployment);
	return {
		liveDeploymentRid: deployment.liveDeploymentRid,
		modelRid: deployment.modelRid,
		modelVersionRid: deployment.modelVersionRid,
		name: deployment.name,
		status,
		replicas: deployment.replicas,
		activeReplicas: status === "STOPPED" ? 0 : deployment.replicas,
		bound: deployment.task !== null,
		task: deployment.task,
		target: deployment.target,
		inputSchema: deployment.inputSchema,
		backend: deployment.backend ?? null,
		createdAt: deployment.createdAt,
		updatedAt: deployment.updatedAt,
	};
};

const percentile = (samples: number[], fraction: number) => {
	if (!samples.length) return 0;
	const sorted = [...samples].sort((a, b) => a - b);
	const index = Math.max(0, Math.ceil(fraction * sorted.length) - 1);
	return Math.round(sorted[index] * 1000) / 1000;
};

export const metricsView = (deployment: LiveDeployment) => ({
	liveDeploymentRid: deployment.liveDeploymentRid,
	status: statusOf(deployment),
	requestCount: deployment.metrics.requestCount,
	rowCount: deployment.metrics.rowCount,
	errorCount: deployment.metrics.errorCount,
	lastRequestAt: deployment.metrics.lastRequestAt,
	latencyMs: {
		p50: percentile(deployment.metrics.latencies, 0.5),
		p95: percentile(deployment.metrics.latencies, 0.95),
	},
});

const modelCtx = (path: string, method: string, payload?: unknown): Ctx => {
	const url = new URL(`http://localhost${path}`);
	return {
		path,
		url,
		method,
		req: new Request(url, {
			method,
			body: payload === undefined ? undefined : JSON.stringify(payload),
		}),
		body: async () => payload,
	};
};

const resolveVersion = async (
	modelRid: string,
	modelVersionRid: string | null,
): Promise<ResolvedVersion | undefined> => {
	const response = await models.handle(
		modelCtx(
			`/models/api/models/${encodeURIComponent(modelRid)}/versions`,
			"GET",
		),
	);
	if (response?.status !== 200) return undefined;
	const page = (await response.json()) as {
		values?: Record<string, unknown>[];
	};
	const trained = (page.values ?? []).filter(
		(item) => typeof item.trainedRows === "number",
	);
	const found = modelVersionRid
		? trained.find(
				(item) =>
					item.rid === modelVersionRid || item.modelVersionRid === modelVersionRid,
			)
		: trained.at(-1);
	if (!found) return undefined;
	return {
		rid: String(found.rid),
		task: String(found.task),
		target: String(found.target),
		features: Array.isArray(found.features) ? (found.features as string[]) : [],
	};
};

const schemaOf = (features: string[]): InputField[] | null =>
	features.length
		? features.map((name) => ({ name, type: "DOUBLE" as const }))
		: null;

const coerce = (value: unknown): number | undefined => {
	if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
	if (typeof value === "boolean") return value ? 1 : 0;
	if (typeof value !== "string" || value.trim() === "") return undefined;
	const parsed = Number(value);
	if (Number.isFinite(parsed)) return parsed;
	const time = Date.parse(value);
	return Number.isFinite(time) ? time : undefined;
};

const rowsOf = (input: unknown): Record<string, unknown>[] | undefined => {
	const source =
		input && typeof input === "object" && !Array.isArray(input)
			? ((input as Record<string, unknown>).rows ?? input)
			: input;
	const rows = Array.isArray(source) ? source : [source];
	if (!rows.length) return undefined;
	const valid = rows.every(
		(row) => row && typeof row === "object" && !Array.isArray(row),
	);
	return valid ? (rows as Record<string, unknown>[]) : undefined;
};

const prepareRows = (
	rows: Record<string, unknown>[],
	fields: string[] | null,
): { prepared: Record<string, number>[] } | { failure: RowFailure } => {
	const prepared: Record<string, number>[] = [];
	for (const [rowIndex, row] of rows.entries()) {
		const out: Record<string, number> = {};
		for (const name of fields ?? Object.keys(row)) {
			const value = coerce(row[name]);
			if (value !== undefined) {
				out[name] = value;
				continue;
			}
			if (fields)
				return {
					failure: {
						rowIndex,
						field: name,
						message:
							row[name] === undefined || row[name] === null
								? `missing required field ${name}`
								: `field ${name} cannot be read as a number`,
					},
				};
		}
		prepared.push(out);
	}
	return { prepared };
};

const record = (
	deployment: LiveDeployment,
	rowCount: number,
	failed: boolean,
	started: number,
) => {
	const { metrics } = deployment;
	metrics.requestCount += 1;
	metrics.rowCount += rowCount;
	if (failed) metrics.errorCount += 1;
	metrics.lastRequestAt = stamp();
	metrics.latencies.push(performance.now() - started);
	if (metrics.latencies.length > maxLatencySamples)
		metrics.latencies.splice(0, metrics.latencies.length - maxLatencySamples);
	persisted.save();
};

export const transform = async (deployment: LiveDeployment, payload: unknown) => {
	const started = performance.now();
	const fail = (response: Response, rowCount = 0) => {
		record(deployment, rowCount, true, started);
		return response;
	};
	if (statusOf(deployment) === "STOPPED")
		return fail(
			conflict("Default:Conflict", {
				liveDeploymentRid: deployment.liveDeploymentRid,
				status: "STOPPED",
			}),
		);
	const body = (payload ?? {}) as Record<string, unknown>;
	const input = body.input ?? body;
	if (!deployment.modelVersionRid || !deployment.task) {
		record(deployment, 0, false, started);
		return json({
			output: input,
			liveDeploymentRid: deployment.liveDeploymentRid,
			status: "SUCCEEDED",
		});
	}
	const rows = rowsOf(input);
	if (!rows)
		return fail(
			invalidArgument("Default:InvalidArgument", {
				message: "input must be a non-empty array of rows or an object with rows",
			}),
		);
	const result = prepareRows(
		rows,
		deployment.inputSchema?.map((field) => field.name) ?? null,
	);
	if ("failure" in result)
		return fail(
			invalidArgument("Default:InvalidArgument", { ...result.failure }),
			rows.length,
		);
	if (deployment.backend) {
		const remote = await invokeEndpoint(deployment.backend.provider, deployment.backend.url, {
			rows: result.prepared,
			modelVersionRid: deployment.modelVersionRid,
		}).catch((error: unknown) => ({
			error: error instanceof Error ? error.message : String(error),
		}));
		const remotePredictions = (remote as { predictions?: unknown[] }).predictions;
		if (!Array.isArray(remotePredictions) || remotePredictions.length !== rows.length)
			return fail(
				conflict("Default:Conflict", {
					liveDeploymentRid: deployment.liveDeploymentRid,
					message:
						(remote as { error?: string }).error ??
						"the remote endpoint did not return one prediction per row",
				}),
				rows.length,
			);
		record(deployment, rows.length, false, started);
		return json({
			output: {
				modelVersionRid: deployment.modelVersionRid,
				task: deployment.task,
				target: deployment.target,
				predictions: remotePredictions,
				rows: rows.map((row, index) => ({ ...row, prediction: remotePredictions[index] })),
				backend: deployment.backend.provider,
			},
			liveDeploymentRid: deployment.liveDeploymentRid,
			status: "SUCCEEDED",
		});
	}
	const response = await models.handle(
		modelCtx(
			`/models/api/models/${encodeURIComponent(deployment.modelRid)}/predict`,
			"POST",
			{ rows: result.prepared, modelVersionRid: deployment.modelVersionRid },
		),
	);
	if (response?.status !== 200) {
		const detail = (await response?.json().catch(() => undefined)) as
			| { parameters?: { message?: string } }
			| undefined;
		return fail(
			invalidArgument("Default:InvalidArgument", {
				message: detail?.parameters?.message ?? "prediction failed",
			}),
			rows.length,
		);
	}
	const { predictions } = (await response.json()) as { predictions: unknown[] };
	record(deployment, rows.length, false, started);
	return json({
		output: {
			modelVersionRid: deployment.modelVersionRid,
			task: deployment.task,
			target: deployment.target,
			predictions,
			rows: rows.map((row, index) => ({ ...row, prediction: predictions[index] })),
		},
		liveDeploymentRid: deployment.liveDeploymentRid,
		status: "SUCCEEDED",
	});
};

const parseSchema = (value: unknown): InputField[] | null | undefined => {
	if (value === undefined || value === null) return null;
	if (!Array.isArray(value) || !value.length) return undefined;
	const fields: InputField[] = [];
	for (const item of value) {
		const name = typeof item === "string" ? item : item?.name;
		if (typeof name !== "string" || !name) return undefined;
		fields.push({ name, type: "DOUBLE" });
	}
	return fields;
};

const parseBackend = async (value: unknown): Promise<Backend | null | undefined | string> => {
	if (value === undefined) return undefined;
	if (value === null) return null;
	const raw = (value ?? {}) as { provider?: unknown; url?: unknown };
	if (typeof raw.url !== "string" || !/^https:\/\//.test(raw.url))
		return "backend.url must be an https url";
	const provider = raw.provider ?? (await workloadProvider("live-serving"));
	if (!isProviderId(provider) || !providerInfo(provider).endpoints)
		return "backend.provider must be a provider that serves endpoints, modal or beam";
	if (!endpointInProviderScope(provider, raw.url))
		return `backend.url must be an endpoint of the configured ${provider} deployment`;
	return { provider, url: raw.url };
};

const invalidBackend = (message: string) =>
	invalidArgument("Default:InvalidArgument", { message });

const parseReplicas = (value: unknown) => {
	if (typeof value !== "number" || !Number.isInteger(value)) return undefined;
	return value >= 0 && value <= maxReplicas ? value : undefined;
};

const invalidReplicas = () =>
	invalidArgument("Default:InvalidArgument", {
		message: `replicas must be an integer from 0 to ${maxReplicas}`,
	});

const beginScaling = (deployment: LiveDeployment) => {
	deployment.status = "SCALING";
	deployment.scalingUntil = Date.now() + scalingMillis;
};

export const createLiveDeployment = async (body: Record<string, unknown>) => {
	const requestedModel =
		typeof body.modelRid === "string" && body.modelRid ? body.modelRid : null;
	const requestedVersion =
		typeof body.modelVersionRid === "string" && body.modelVersionRid
			? body.modelVersionRid
			: null;
	const replicas = body.replicas === undefined ? 1 : parseReplicas(body.replicas);
	if (replicas === undefined) return invalidReplicas();
	const schema = parseSchema(body.inputSchema);
	if (schema === undefined)
		return invalidArgument("Default:InvalidArgument");
	const backend = await parseBackend(body.backend);
	if (typeof backend === "string") return invalidBackend(backend);
	const modelRid = requestedModel ?? `ri.models.main.model.${crypto.randomUUID()}`;
	const resolved = requestedModel
		? await resolveVersion(modelRid, requestedVersion)
		: undefined;
	const time = stamp();
	const deployment: LiveDeployment = {
		liveDeploymentRid: rid(),
		modelRid,
		modelVersionRid: resolved?.rid ?? requestedVersion,
		name: typeof body.name === "string" && body.name ? body.name : "Live deployment",
		status: replicas === 0 ? "STOPPED" : "AVAILABLE",
		replicas,
		scalingUntil: 0,
		task: resolved?.task ?? null,
		target: resolved?.target ?? null,
		inputSchema: schema ?? schemaOf(resolved?.features ?? []),
		backend: backend ?? null,
		createdAt: time,
		updatedAt: time,
		metrics: {
			requestCount: 0,
			rowCount: 0,
			errorCount: 0,
			lastRequestAt: null,
			latencies: [],
		},
	};
	deployments.set(deployment.liveDeploymentRid, deployment);
	persisted.save();
	return json(view(deployment));
};

const update = async (deployment: LiveDeployment, ctx: Ctx) => {
	const body = ((await ctx.body()) ?? {}) as Record<string, unknown>;
	let resolved: ResolvedVersion | undefined;
	if (typeof body.modelVersionRid === "string" && body.modelVersionRid) {
		resolved = await resolveVersion(deployment.modelRid, body.modelVersionRid);
		if (!resolved)
			return resourceNotFound("Default:NotFound", {
				modelRid: deployment.modelRid,
				modelVersionRid: body.modelVersionRid,
			});
	}
	const replicas =
		body.replicas === undefined ? undefined : parseReplicas(body.replicas);
	if (body.replicas !== undefined && replicas === undefined)
		return invalidReplicas();
	const backend = await parseBackend(body.backend);
	if (typeof backend === "string") return invalidBackend(backend);
	if (backend !== undefined) deployment.backend = backend;
	if (typeof body.name === "string" && body.name) deployment.name = body.name;
	if (replicas !== undefined) {
		const changed = replicas !== deployment.replicas;
		deployment.replicas = replicas;
		if (replicas === 0) deployment.status = "STOPPED";
		else if (changed || statusOf(deployment) === "STOPPED")
			beginScaling(deployment);
	}
	if (body.status === "STOPPED") deployment.status = "STOPPED";
	if (body.status === "AVAILABLE" && statusOf(deployment) === "STOPPED") {
		if (deployment.replicas === 0) deployment.replicas = 1;
		beginScaling(deployment);
	}
	if (resolved) {
		deployment.modelVersionRid = resolved.rid;
		deployment.task = resolved.task;
		deployment.target = resolved.target;
		deployment.inputSchema = schemaOf(resolved.features);
	}
	deployment.updatedAt = stamp();
	persisted.save();
	return json(view(deployment));
};

const deployRemote = async (deployment: LiveDeployment, ctx: Ctx) => {
	const body = ((await ctx.body()) ?? {}) as { provider?: unknown };
	const provider = body.provider ?? (await workloadProvider("live-serving"));
	if (!isProviderId(provider) || !providerInfo(provider).endpoints)
		return invalidBackend("provider must be modal or beam");
	const artifact = deployment.modelVersionRid
		? trainedArtifactOf(deployment.modelVersionRid)
		: undefined;
	if (!deployment.modelVersionRid || !artifact)
		return conflict("Default:Conflict", {
			liveDeploymentRid: deployment.liveDeploymentRid,
		});
	try {
		const url = await deployModelEndpoint(provider, deployment.modelVersionRid, artifact);
		deployment.backend = { provider, url };
	} catch (error) {
		return conflict("Default:Conflict", {
			liveDeploymentRid: deployment.liveDeploymentRid,
			message: error instanceof Error ? error.message : String(error),
		});
	}
	deployment.updatedAt = stamp();
	persisted.save();
	return json(view(deployment));
};

const lifecycle = (deployment: LiveDeployment, action: "start" | "stop") => {
	const stopped = statusOf(deployment) === "STOPPED";
	if (action === "stop" && stopped)
		return conflict("Default:Conflict", {
			liveDeploymentRid: deployment.liveDeploymentRid,
		});
	if (action === "start" && !stopped)
		return conflict("Default:Conflict", {
			liveDeploymentRid: deployment.liveDeploymentRid,
		});
	if (action === "stop") deployment.status = "STOPPED";
	else {
		if (deployment.replicas === 0) deployment.replicas = 1;
		beginScaling(deployment);
	}
	deployment.updatedAt = stamp();
	persisted.save();
	return json(view(deployment));
};

const event = (deployment: LiveDeployment, type: string) => {
	if (!deployment.conjure) return;
	deployment.conjure.generation += 1;
	deployment.conjure.events.push({ eventId: crypto.randomUUID(), timestamp: stamp(), type, modelVersionRid: deployment.modelVersionRid });
	deployment.updatedAt = stamp();
	persisted.save();
};

const direct = (deployment: LiveDeployment | undefined) => deployment?.conjure;
const conjureView = (deployment: LiveDeployment) => ({
	liveRid: deployment.liveDeploymentRid,
	modelRid: deployment.modelRid,
	modelVersionRid: deployment.modelVersionRid,
	deploymentStatus: { state: statusOf(deployment) === "STOPPED" ? "DISABLED" : statusOf(deployment) === "SCALING" ? "STARTING" : "ACTIVE", upgradeStatus: { state: statusOf(deployment) === "STOPPED" ? "DISABLED" : statusOf(deployment) === "SCALING" ? "IN_PROGRESS" : "COMPLETE" } },
	generation: direct(deployment)?.generation ?? 0,
});

const createConjure = async (ctx: Ctx, mode: string) => {
	const body = ((await ctx.body()) ?? {}) as Record<string, any>;
	const modelRid = body.targetModelVersion?.modelRid ?? body.modelRid ?? body.parentRid;
	if (typeof modelRid !== "string" || !modelRid)
		return invalidArgument("Default:InvalidArgument", { message: "modelRid or targetModelVersion.modelRid is required" });
	const version = body.targetModelVersion?.modelVersionRid ?? body.modelVersionRid ?? null;
	const metadata = body.metadata ?? { type: mode, [mode]: {} };
	const modelBranch = metadata?.direct?.modelBranch ?? body.modelBranch ?? "master";
	const response = await createLiveDeployment({
		modelRid,
		modelVersionRid: version,
		name: body.displayName ?? body.name ?? "Live deployment",
		replicas: body.runtimeConfiguration?.v2?.minReplicas ?? body.runtimeConfiguration?.minReplicas,
	});
	if (!response.ok) return response;
	const created = await response.json();
	const deployment = deployments.get(created.liveDeploymentRid)!;
	deployment.conjure = {
		parentRid: body.parentRid ?? modelRid,
		modelBranch,
		runtimeConfiguration: body.runtimeConfiguration ?? {},
		metadata,
		ontologyRid: body.ontologyBinding ?? body.ontologyRid,
		generation: 0,
		events: [],
	};
	await event(deployment, "CREATED");
	return json({ ...conjureView(deployment), deploymentRid: deployment.liveDeploymentRid });
};

const functionFor = (modelRid: string, branch: string) =>
	[...deployments.values()].filter((item) => item.modelRid === modelRid && direct(item)?.modelBranch === branch).at(-1);

const publishDirectFunction = async (deployment: LiveDeployment, input: Record<string, any>) => {
	const state = direct(deployment)!;
	const apiName = input.apiName ?? state.codegenApiName;
	const registered = registerSourceFunction({
		displayName: input.displayName ?? deployment.name,
		apiName,
		functionRid: state.function?.functionRid,
		source: "",
		locator: { type: "liveDeployment", liveDeployment: { rid: deployment.liveDeploymentRid } },
		inputs: [{ name: "input", required: true }],
	});
	if ("error" in registered) return invalidArgument("Default:InvalidArgument", { message: `function ${registered.error}` });
	state.function = { ...registered, isRowWise: input.isRowWise ?? state.function?.isRowWise ?? false, ontologyBinding: input.ontologyBinding ?? state.function?.ontologyBinding };
	state.codegenApiName = apiName;
	state.ontologyRid = input.ontologyBinding ?? state.ontologyRid;
	await event(deployment, "FUNCTION_PUBLISHED");
	return json(registered);
};

const handleConjureDeployment = async (ctx: Ctx, path: string): Promise<Response | undefined> => {
	const method = ctx.method;
	if (path === "/deployment" && method === "POST") return createConjure(ctx, "direct");
	if (path === "/deployment/legacy" && method === "POST") return createConjure(ctx, "legacy");
	if (path === "/deployment/function" && method === "POST") {
		const body = (await ctx.body()) as Record<string, any>;
		const modelRid = body?.modelRid;
		if (typeof modelRid !== "string") return invalidArgument("Default:InvalidArgument", { message: "modelRid required" });
		let deployment = functionFor(modelRid, body.modelBranch ?? "master");
		if (!deployment) {
			const response = await createConjure({ ...ctx, body: async () => ({ modelRid, modelBranch: body.modelBranch, ontologyBinding: body.ontologyBinding }) }, "direct");
			if (!response.ok) return response;
			deployment = deployments.get((await response.json()).liveRid)!;
		}
		return publishDirectFunction(deployment, body);
	}
	if (path === "/deployment/codegen-metadata" && method === "POST") {
		const rids = await ctx.body();
		if (!Array.isArray(rids)) return invalidArgument("Default:InvalidArgument", { message: "expected deployment RID array" });
		return json(Object.fromEntries(rids.filter((rid): rid is string => typeof rid === "string" && !!direct(deployments.get(rid)!)).map((rid) => [rid, { codegenApiName: direct(deployments.get(rid)!)?.codegenApiName ?? null, ontologyRid: direct(deployments.get(rid)!)?.ontologyRid ?? null }])));
	}
	const byApi = path.match(/^\/deployment\/codegen-api-name\/([^/]+)\/([^/]+)$/);
	if (byApi && method === "GET") {
		const match = [...deployments.values()].find((item) => direct(item)?.ontologyRid === decodeURIComponent(byApi[1]) && direct(item)?.codegenApiName === decodeURIComponent(byApi[2]));
		return match ? json({ liveRid: match.liveDeploymentRid }) : resourceNotFound("Default:NotFound");
	}
	const byOntology = path.match(/^\/deployment\/codegen-deployments\/([^/]+)$/);
	if (byOntology && method === "GET") return json({ liveRids: [...deployments.values()].filter((item) => direct(item)?.ontologyRid === decodeURIComponent(byOntology[1])).map((item) => item.liveDeploymentRid) });
	const byModel = path.match(/^\/deployment\/model\/([^/]+)(?:\/(.+))?$/);
	if (byModel) {
		const modelRid = decodeURIComponent(byModel[1]);
		const tail = byModel[2];
		const branch = tail?.match(/^branch\/([^/]+)\/function$/);
		if (branch) {
			const deployment = functionFor(modelRid, decodeURIComponent(branch[1]));
			if (method === "GET") return deployment?.conjure?.function ? json(deployment.conjure.function) : resourceNotFound("Default:NotFound");
			if (method === "PUT") return deployment ? publishDirectFunction(deployment, (await ctx.body()) ?? {}) : resourceNotFound("Default:NotFound");
		}
		if (method !== "GET") return undefined;
		const values = [...deployments.values()].filter((item) => item.modelRid === modelRid && !!direct(item));
		if (!tail) return json({ deployments: values.map(conjureView) });
		const match = values.find((item) => item.modelVersionRid === decodeURIComponent(tail));
		return match ? json(conjureView(match)) : resourceNotFound("Default:NotFound");
	}
	const matched = path.match(/^\/deployment\/([^/]+)(?:\/(.*))?$/);
	if (!matched) return undefined;
	const liveRid = decodeURIComponent(matched[1]);
	const tail = matched[2] ?? "";
	const deployment = deployments.get(liveRid);
	if (!deployment || !direct(deployment)) return resourceNotFound("Default:NotFound", { liveRid });
	const state = direct(deployment)!;
	if (!tail && method === "DELETE") {
		deployments.delete(liveRid);
		await persisted.save();
		return new Response(null, { status: 204 });
	}
	if (method === "PUT") {
		if (tail === "codegen-api-name") {
			const apiName = ctx.url.searchParams.get("apiName");
			if (!apiName) return invalidArgument("Default:InvalidArgument", { message: "apiName required" });
			state.codegenApiName = apiName;
		} else if (tail === "direct-deployment-metadata") {
			const body = (await ctx.body()) ?? {};
			const configuration = body.runtimeConfiguration;
			const replicas = configuration?.v2?.minReplicas ?? configuration?.minReplicas;
			if (replicas !== undefined && parseReplicas(replicas) === undefined) return invalidReplicas();
			state.runtimeConfiguration = configuration ?? state.runtimeConfiguration;
			if (replicas !== undefined) {
				deployment.replicas = replicas;
				if (replicas === 0) deployment.status = "STOPPED";
				else if (deployment.status !== "STOPPED") beginScaling(deployment);
			}
			state.metadata = { ...state.metadata, ...body };
		} else if (tail === "upgrade" || tail === "upgrade/legacy") {
			const body = (await ctx.body()) ?? {};
			const version = body.targetModelVersion?.modelVersionRid ?? body.modelVersionRid;
			if (typeof version !== "string" || !version) return invalidArgument("Default:InvalidArgument", { message: "modelVersionRid required" });
			const resolved = await resolveVersion(deployment.modelRid, version);
			deployment.modelVersionRid = version;
			deployment.task = resolved?.task ?? null;
			deployment.target = resolved?.target ?? null;
			deployment.inputSchema = schemaOf(resolved?.features ?? []);
			state.metadata = { ...state.metadata, ...body };
			if (deployment.status !== "STOPPED") beginScaling(deployment);
		} else if (tail === "disable") deployment.status = "STOPPED";
		else return undefined;
		await event(deployment, tail.toUpperCase());
		return new Response(null, { status: 204 });
	}
	if (method === "POST" && ["start", "start-build", "force-refresh"].includes(tail)) {
		if (tail === "start" && deployment.status === "STOPPED") {
			if (!deployment.replicas) deployment.replicas = 1;
			beginScaling(deployment);
		}
		if (tail === "start-build" || tail === "force-refresh") {
			const resolved = await resolveVersion(deployment.modelRid, deployment.modelVersionRid);
			deployment.task = resolved?.task ?? null;
			deployment.target = resolved?.target ?? null;
			deployment.inputSchema = schemaOf(resolved?.features ?? []);
			if (tail === "start-build" && deployment.status !== "STOPPED") beginScaling(deployment);
		}
		await event(deployment, tail.toUpperCase());
		return new Response(null, { status: 204 });
	}
	if (method !== "GET") return undefined;
	if (tail === "alias") return json({ alias: state.codegenApiName ?? deployment.name });
	if (tail === "current") return json({ modelRid: deployment.modelRid, modelVersionRid: deployment.modelVersionRid });
	if (tail === "current/transform-api-v2" || tail === "current/transform-execution-api") return json({ liveRid, modelVersionRid: deployment.modelVersionRid, url: `${prefix}/inference/transform/${encodeURIComponent(liveRid)}/v2` });
	if (tail === "metadata") return json({ ...state.metadata, codegenApiName: state.codegenApiName ?? null, modelBranch: state.modelBranch });
	if (tail === "parent") return json({ parentRid: state.parentRid, modelRid: deployment.modelRid });
	if (tail === "runtime-configuration") return json(state.runtimeConfiguration);
	if (tail === "status" || tail === "status/v2") return json(conjureView(deployment));
	if (tail === "status/upgrade") return json({ state: statusOf(deployment), generation: state.generation, modelVersionRid: deployment.modelVersionRid });
	if (tail === "events") {
		const offset = Math.max(0, Number(ctx.url.searchParams.get("pageToken") ?? 0) || 0);
		const size = Math.max(1, Math.min(100, Number(ctx.url.searchParams.get("pageSize") ?? 50) || 50));
		return json({ values: state.events.slice(offset, offset + size), nextPageToken: offset + size < state.events.length ? String(offset + size) : null });
	}
	return undefined;
};

export default {
	name: "foundry-ml-live",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length).replace(/\/+$/, "") || "/";
		const all = () =>
			json({ values: [...deployments.values()].map(view), nextPageToken: null });
		if (path === "/deployment" || path.startsWith("/deployment/"))
			return handleConjureDeployment(ctx, path);
		if ((path === "" || path === "/") && ctx.method === "GET") return all();
		if (path === "/liveDeployments" && ctx.method === "GET") return all();
		if (path === "/liveDeployments" && ctx.method === "POST")
			return createLiveDeployment((await ctx.body()) ?? {});
		const match = path.match(
			/^\/liveDeployments\/([^/]+)(?:\/(transformJson|metrics|start|stop|deployRemote))?$/,
		);
		if (match) {
			const liveDeploymentRid = decodeURIComponent(match[1]);
			const action = match[2];
			const deployment = deployments.get(liveDeploymentRid);
			if (!deployment) return notFound(liveDeploymentRid);
			if (!action && ctx.method === "GET") return json(view(deployment));
			if (!action && (ctx.method === "PUT" || ctx.method === "PATCH"))
				return update(deployment, ctx);
			if (!action && ctx.method === "DELETE") {
				deployments.delete(liveDeploymentRid);
				persisted.save();
				return new Response(null, { status: 204 });
			}
			if (action === "transformJson" && ctx.method === "POST")
				return transform(deployment, await ctx.body());
			if (action === "deployRemote" && ctx.method === "POST")
				return deployRemote(deployment, ctx);
			if (action === "metrics" && ctx.method === "GET")
				return json(metricsView(deployment));
			if ((action === "start" || action === "stop") && ctx.method === "POST")
				return lifecycle(deployment, action);
		}
		const hasRid = path.split("/").some((part) => part.startsWith("ri."));
		if (hasRid) return resourceNotFound("Default:NotFound");
		return endpointNotFound("FoundryMlLive", ctx.method, ctx.path);
	},
} satisfies Service;

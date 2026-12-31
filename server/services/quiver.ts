import { assertAccess, READ, WRITE } from "../lib/access";
import { avatarUrl } from "../lib/avatars";
import { conjureErrorResponse } from "../lib/conjure";
import { can } from "../lib/authz";
import { kvGet, kvWriter } from "../db";
import {
	ComputeError,
	type Context,
	evaluate,
	isSummarizer,
	type Node,
	type Point,
	summarize,
	toInstant,
} from "../lib/codex-compute";
import { currentUser } from "../lib/current-user";
import { getPoints } from "../lib/ts-points";
import { byRid, me, type Resource, resources } from "../lib/store";
import { json, type Service } from "../router";
import { mergeQuiverStates } from "./quiver-merge";

type ArtifactValue = {
	type: "dashboardArtifactValue";
	dashboardArtifactValue: { value: unknown; signature: unknown };
};

type Artifact = {
	artifactRid: string;
	artifactVersion: string;
	metadata: { type: string };
	value: ArtifactValue;
	provenance?: unknown;
	analysisRid?: string;
	analysisVersion?: number;
	authorUserId?: string;
	writeTimestamp?: string;
	comment?: string;
};

type State = {
	id: string;
	analysisRid: string;
	value: string;
	prevKey?: string;
	readTimestamp: string;
	createdBy?: string;
	version: number;
};
type Analysis = {
	rid: string;
	stateId: string;
	history: string[];
	resource: Resource;
};
type StoredData = {
	configurations: Record<string, unknown>;
	states: Record<string, State>;
	analyses: Record<string, Analysis>;
	artifacts?: Artifact[];
	artifactHeaders?: Record<
		string,
		{ resource: Resource; metadata: { type: string }; analysisRid?: string; visibility?: string }
	>;
};
const data: StoredData = ((await kvGet<StoredData>("quiver", "data")) as StoredData) || {
	configurations: {},
	states: {},
	analyses: {},
};
for (const analysis of Object.values(data.analyses)) {
	if (!resources.some((resource) => resource.rid === analysis.rid))
		resources.push(analysis.resource);
}
const write = kvWriter("quiver", "data", () => {
	data.artifactHeaders = Object.fromEntries(artifactHeaders);
	return data;
});
const persist = () => write();
const latestState = (analysis: Analysis) => data.states[analysis.history.at(-1) ?? analysis.stateId];

data.artifacts ??= [];
const artifacts = data.artifacts;
const artifactHeaders = new Map(Object.entries(data.artifactHeaders ?? {}));
for (const header of artifactHeaders.values()) {
	if (!resources.some((resource) => resource.rid === header.resource.rid))
		resources.push(header.resource);
}

export const quiverArtifacts = () => artifacts;

const baselineSchemaVersion = "0.44.0";
const versionedView = (artifact: Artifact) => ({ schemaVersion: baselineSchemaVersion, ...artifact });
export const latestQuiverArtifact = (rid: string) => {
	const latest = artifacts.filter((artifact) => artifact.artifactRid === rid).at(-1);
	return latest && versionedView(latest);
};

export const listQuiverArtifactsForSearch = () => {
	const results: Array<{
		artifactRid: string;
		version: string;
		name: string;
		documentation?: string;
		type: string;
		inputs: Array<{
			name: string;
			type?: string;
			objectTypeId?: string;
		}>;
		outputs: Array<{
			name: string;
			type?: string;
			objectTypeId?: string;
		}>;
		analysisRid?: string;
		created?: string;
		modified?: string;
	}> = [];

	const mapParam = (param: Record<string, unknown>) => {
		const name = typeof param?.name === "string" ? param.name : "input";
		const inputOrOutput = param?.inputType ?? param?.outputType ?? param?.type;
		if (typeof inputOrOutput === "string") {
			return { name, type: inputOrOutput.toUpperCase() };
		}
		if (inputOrOutput && typeof inputOrOutput === "object") {
			const io = inputOrOutput as Record<string, unknown>;
			const kind = io.type;
			const obj = io.object as Record<string, unknown> | undefined;
			if (kind === "object" && typeof obj?.objectTypeId === "string") {
				return {
					name,
					type: "OBJECT",
					objectTypeId: obj.objectTypeId,
				};
			}
			const objSet = io.objectSet as Record<string, unknown> | undefined;
			if (kind === "objectSet" && typeof objSet?.objectTypeId === "string") {
				return {
					name,
					type: "OBJECT_SET",
					objectTypeId: objSet.objectTypeId,
				};
			}
			if (typeof kind === "string") {
				return {
					name,
					type: kind.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase(),
				};
			}
		}
		return {
			name,
			...(typeof param?.objectTypeId === "string"
				? { objectTypeId: param.objectTypeId }
				: {}),
		};
	};

	for (const [artifactRid, header] of artifactHeaders.entries()) {
		const latest = artifacts
			.filter((a) => a.artifactRid === artifactRid)
			.at(-1);
		const version = latest?.artifactVersion ?? "1";
		const val = (latest?.value ?? {}) as Record<string, unknown>;
		const dashVal = val.dashboardArtifactValue as
			| Record<string, unknown>
			| undefined;
		const fnVal = val.functionArtifactValueV2 as
			| Record<string, unknown>
			| undefined;
		const metaVal = (latest?.metadata ?? {}) as Record<string, unknown>;
		const sig = (dashVal?.signature ??
			fnVal?.signature ??
			metaVal.functionMetadataV1 ??
			{}) as Record<string, unknown>;
		const rawInputs = Array.isArray(sig.inputs)
			? (sig.inputs as Record<string, unknown>[])
			: [];
		const rawOutputs = Array.isArray(sig.outputs)
			? (sig.outputs as Record<string, unknown>[])
			: [];
		const metaType = String(header.metadata?.type ?? "DASHBOARD").toUpperCase();
		const artifactType = metaType.includes("FUNCTION")
			? "FUNCTION"
			: metaType.includes("TEMPLATE")
				? "TEMPLATE"
				: "DASHBOARD";
		results.push({
			artifactRid,
			version,
			name: header.resource.name,
			documentation:
				typeof sig.documentation === "string"
					? sig.documentation
					: header.resource.description,
			type: artifactType,
			inputs: rawInputs.map(mapParam),
			outputs: rawOutputs.map(mapParam),
			analysisRid: latest?.analysisRid ?? header.analysisRid,
			created: header.resource.createdAt,
			modified: header.resource.updatedAt,
		});
	}

	for (const analysis of Object.values(data.analyses)) {
		if (results.some((r) => r.analysisRid === analysis.rid)) continue;
		results.push({
			artifactRid: analysis.rid,
			version: String(analysis.history.length || 1),
			name: analysis.resource.name,
			documentation: analysis.resource.description,
			type: "ANALYSIS",
			inputs: [],
			outputs: [],
			analysisRid: analysis.rid,
			created: analysis.resource.createdAt,
			modified: analysis.resource.updatedAt,
		});
	}

	return results;
};

export const renameQuiverAnalysis = (rid: string, name: string) => {
	const analysis = data.analyses[rid];
	if (!analysis || !name.trim() || name.includes("/")) return undefined;
	if (
		resources.some(
			(resource) =>
				resource.rid !== rid &&
				resource.parent === analysis.resource.parent &&
				resource.name === name,
		)
	)
		return undefined;
	analysis.resource.name = name;
	analysis.resource.updatedAt = new Date().toISOString();
	persist();
	return analysis.resource;
};

const notFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Quiver:ArtifactNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { artifactRid: rid },
		},
		{ status: 404 },
	);

export type QuiverPointSource = (
	seriesId: string,
	fromMs: number,
	toMs: number,
	limit?: number,
) => Promise<Point[]>;

type JobStatus = "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED";
type Job = {
	jobId: string;
	status: JobStatus;
	submittedAt: string;
	finishedAt?: string;
	error?: { errorName: string; message: string };
	result?:
		| { kind: "series"; count: number; points: Point[] }
		| { kind: "summary"; summary: unknown };
};

let pointSource: QuiverPointSource | undefined;

export const setQuiverPointSource = (source: QuiverPointSource | undefined) => {
	pointSource = source;
};

const defaultPointSource: QuiverPointSource = async (seriesId, ...range) => {
	await assertAccess(seriesId, READ);
	return getPoints(seriesId, ...range);
};

const jobs = new Map<string, Job>();
const maxJobs = 200;

const invalidNode = (message: string) =>
	new ComputeError("Quiver:InvalidNodeConfig", message);

const nodeId = (node: Node) => node.identifier?.id ?? "";

const asPointSet = (points: Point[]): Node => {
	const kind = typeof points[0]?.v === "string" ? "enum" : "numeric";
	return {
		identifier: { namespace: "quiver", id: "point-set" },
		parameterizedConfig: {
			type: kind,
			[kind]: {
				points: points.map((p) => ({
					timestamp: toInstant(p.t),
					value: p.v,
				})),
			},
		},
	};
};

const numbers = (points: Point[]) => {
	for (const p of points)
		if (typeof p.v !== "number")
			throw new ComputeError(
				"Quiver:InvalidChildOutput",
				"expected a numeric series",
			);
	return points as { t: number; v: number }[];
};

const positive = (value: unknown, name: string) => {
	if (typeof value !== "number" || !(value > 0))
		throw invalidNode(`${name} must be a positive number`);
	return value;
};

const aggregate = (kind: unknown, values: { t: number; v: number }[]) => {
	if (values.length === 0) return undefined;
	switch (kind ?? "mean") {
		case "sum":
			return values.reduce((total, p) => total + p.v, 0);
		case "mean":
			return values.reduce((total, p) => total + p.v, 0) / values.length;
		case "min":
			return values.reduce((low, p) => (p.v < low ? p.v : low), values[0].v);
		case "max":
			return values.reduce((high, p) => (p.v > high ? p.v : high), values[0].v);
		case "count":
			return values.length;
		case "first":
			return values[0].v;
		case "last":
			return values[values.length - 1].v;
		default:
			throw invalidNode(`unknown aggregate ${String(kind)}`);
	}
};

const rolling = (input: Point[], config: Record<string, any>) => {
	const windowMs = positive(config.windowMs, "windowMs");
	const values = numbers(input);
	const out: Point[] = [];
	let start = 0;
	for (let end = 0; end < values.length; end++) {
		while (values[start].t <= values[end].t - windowMs) start++;
		const result = aggregate(config.aggregate, values.slice(start, end + 1));
		if (result !== undefined) out.push({ t: values[end].t, v: result });
	}
	return out;
};

const resample = (input: Point[], config: Record<string, any>) => {
	const interval = positive(config.intervalMs, "intervalMs");
	const buckets = new Map<number, { t: number; v: number }[]>();
	for (const p of numbers(input)) {
		const key = Math.floor(p.t / interval) * interval;
		const list = buckets.get(key);
		if (list) list.push(p);
		else buckets.set(key, [p]);
	}
	const out: Point[] = [];
	for (const key of [...buckets.keys()].sort((a, b) => a - b)) {
		const result = aggregate(config.aggregate, buckets.get(key) ?? []);
		if (result !== undefined) out.push({ t: key, v: result });
	}
	return out;
};

const arithmetic = (inputs: Point[][], config: Record<string, any>) => {
	const ops: Record<string, (a: number, b: number) => number> = {
		add: (a, b) => a + b,
		subtract: (a, b) => a - b,
		multiply: (a, b) => a * b,
		divide: (a, b) => a / b,
	};
	const op = ops[config.op];
	if (!op) throw invalidNode(`unknown arithmetic op ${String(config.op)}`);
	const left = numbers(inputs[0] ?? []);
	if (inputs.length === 1) {
		if (typeof config.operand !== "number")
			throw invalidNode("arithmetic needs a second child or an operand");
		return left.map((p) => ({ t: p.t, v: op(p.v, config.operand) }));
	}
	const right = new Map(numbers(inputs[1]).map((p) => [p.t, p.v]));
	const out: Point[] = [];
	for (const p of left) {
		const other = right.get(p.t);
		if (other !== undefined) out.push({ t: p.t, v: op(p.v, other) });
	}
	return out;
};

const threshold = (input: Point[], config: Record<string, any>) => {
	const limit = config.value;
	if (typeof limit !== "number")
		throw invalidNode("threshold needs a numeric value");
	const tests: Record<string, (v: number) => boolean> = {
		gt: (v) => v > limit,
		gte: (v) => v >= limit,
		lt: (v) => v < limit,
		lte: (v) => v <= limit,
	};
	const test = tests[config.comparison ?? "gt"];
	if (!test)
		throw invalidNode(`unknown comparison ${String(config.comparison)}`);
	return numbers(input).map((p) => ({ t: p.t, v: test(p.v) ? 1 : 0 }));
};

const derivative = (input: Point[], config: Record<string, any>) => {
	const perMs = positive(config.perMs ?? 1000, "perMs");
	const values = numbers(input);
	const out: Point[] = [];
	for (let i = 1; i < values.length; i++) {
		const span = values[i].t - values[i - 1].t;
		if (span > 0)
			out.push({
				t: values[i].t,
				v: ((values[i].v - values[i - 1].v) * perMs) / span,
			});
	}
	return out;
};

type RunRequest = {
	graph: Node;
	fromMs: number;
	toMs: number;
	limit?: number;
	resultLimit?: number;
};

const collectReads = (node: Node, ids = new Set<string>()) => {
	if (nodeId(node) === "read-series") {
		const seriesId = node.parameterizedConfig?.seriesId;
		if (typeof seriesId !== "string")
			throw invalidNode("read-series needs a seriesId");
		ids.add(seriesId);
	}
	for (const child of node.children ?? []) collectReads(child, ids);
	return ids;
};

const runGraph = async (request: RunRequest, source: QuiverPointSource) => {
	const loaded = new Map<string, Point[]>();
	for (const seriesId of collectReads(request.graph))
		loaded.set(
			seriesId,
			await source(seriesId, request.fromMs, request.toMs, request.limit),
		);
	const context: Context = {
		formula: () => {
			throw new ComputeError(
				"Quiver:UnsupportedComputation",
				"dsl formulas need a compiler",
			);
		},
		series: () => undefined,
	};
	const series = (node: Node): Point[] => {
		const config = node.parameterizedConfig ?? {};
		const kids = node.children ?? [];
		switch (nodeId(node)) {
			case "read-series":
				return loaded.get(config.seriesId) ?? [];
			case "rolling":
				return rolling(series(kids[0]), config);
			case "resample":
				return resample(series(kids[0]), config);
			case "arithmetic":
				return arithmetic(kids.map(series), config);
			case "threshold":
				return threshold(series(kids[0]), config);
			case "derivative":
				return derivative(series(kids[0]), config);
			default:
				return evaluate(
					{ ...node, children: kids.map((kid) => asPointSet(series(kid))) },
					context,
				);
		}
	};
	const root = request.graph;
	if (isSummarizer(root)) {
		const child = root.children?.[0];
		if (!child)
			throw new ComputeError(
				"Quiver:InvalidChildCount",
				"summarizer needs one child",
			);
		const summary = summarize(
			{
				...root,
				children: [asPointSet(series(child))],
				parameterizedConfig: {
					startTimestamp: toInstant(request.fromMs),
					endTimestamp: toInstant(request.toMs),
					windowSize: {
						seconds: Math.max(
							1,
							Math.ceil((request.toMs - request.fromMs) / 1000),
						),
						subsecondNanos: 0,
					},
					...root.parameterizedConfig,
				},
			},
			context,
		);
		return { kind: "summary" as const, summary };
	}
	const points = series(root);
	return {
		kind: "series" as const,
		count: points.length,
		points: request.resultLimit ? points.slice(0, request.resultLimit) : points,
	};
};

const runnerNodeIds = new Set([
	"read-series",
	"rolling",
	"resample",
	"arithmetic",
	"threshold",
	"derivative",
]);

export const usesQuiverNodes = (node: Node): boolean =>
	runnerNodeIds.has(nodeId(node)) ||
	(node.children ?? []).some(usesQuiverNodes);

export const computeQuiverGraph = (
	graph: Node,
	fromMs: number,
	toMs: number,
) => runGraph({ graph, fromMs, toMs }, pointSource ?? defaultPointSource);

const parseRequest = (request: any): RunRequest | undefined => {
	const graph = request?.graph;
	if (!graph || typeof graph !== "object" || typeof graph.identifier?.id !== "string")
		return undefined;
	if (
		!Number.isFinite(request.fromMs) ||
		!Number.isFinite(request.toMs) ||
		request.toMs <= request.fromMs
	)
		return undefined;
	return {
		graph,
		fromMs: request.fromMs,
		toMs: request.toMs,
		limit: Number.isFinite(request.limit) ? request.limit : undefined,
		resultLimit: Number.isFinite(request.resultLimit)
			? request.resultLimit
			: undefined,
	};
};

const submitJob = (request: RunRequest) => {
	const job: Job = {
		jobId: crypto.randomUUID(),
		status: "PENDING",
		submittedAt: new Date().toISOString(),
	};
	jobs.set(job.jobId, job);
	for (const id of jobs.keys()) {
		if (jobs.size <= maxJobs) break;
		jobs.delete(id);
	}
	setTimeout(async () => {
		job.status = "RUNNING";
		try {
			job.result = await runGraph(request, pointSource ?? defaultPointSource);
			job.status = "SUCCEEDED";
		} catch (error) {
			job.status = "FAILED";
			job.error = {
				errorName:
					error instanceof ComputeError ? error.errorName : "Quiver:JobFailed",
				message: error instanceof Error ? error.message : String(error),
			};
		}
		job.finishedAt = new Date().toISOString();
	}, 0);
	return job;
};

const jobRoute = async (
	rest: string,
	method: string,
	body: () => Promise<any>,
) => {
	if (method === "POST" && rest === "/time-series/v1/jobs") {
		const request = parseRequest(await body());
		if (!request)
			return conjureErrorResponse("INVALID_ARGUMENT");
		const job = submitJob(request);
		return json({ jobId: job.jobId, status: job.status });
	}
	const match = rest.match(/^\/time-series\/v1\/jobs\/([^/]+)(\/result)?$/);
	if (!match || method !== "GET") return undefined;
	const job = jobs.get(match[1]);
	if (!job) return notFound(match[1]);
	if (!match[2]) {
		const { result: _result, ...status } = job;
		return json(status);
	}
	if (job.status === "FAILED")
		return json({ status: job.status, error: job.error }, { status: 409 });
	if (job.status !== "SUCCEEDED")
		return json({ status: job.status }, { status: 202 });
	return json({ status: job.status, ...job.result });
};

const validateStateValue = (value: unknown) => {
	if (typeof value !== "string") return false;
	try {
		const parsed = JSON.parse(value);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed);
	} catch {
		return false;
	}
};

const savedAncestor = (analysis: Analysis, key?: string) => {
	const saved = new Set(analysis.history);
	let current = key;
	for (let depth = 0; current && depth < 10_000; depth++) {
		if (saved.has(current)) return current;
		current = data.states[current]?.prevKey;
	}
	return undefined;
};

const sessions = new Map<
	string,
	Map<
		string,
		{
			user: Record<string, unknown>;
			time: string;
		}
	>
>();

const sessionUser = () => {
	const user = currentUser();
	return {
		attributes: [],
		__typename: "User",
		id: user.id,
		firstName: user.displayName,
		fullName: user.displayName,
		displayName: user.displayName,
		email: user.email,
		username: user.username,
		imageUrl: avatarUrl(String(user.id)),
		initials: user.displayName.slice(0, 1).toUpperCase(),
		permissions: { __typename: "UserPermissions", isCurrentUser: true },
		_id: Buffer.from(`fossantir:User:${user.id}`).toString("base64"),
	};
};

export const refreshQuiverAnalysisSession = (analysisRid: string) => {
	const now = new Date();
	const user = sessionUser();
	const byUser = sessions.get(analysisRid) ?? new Map();
	byUser.set(String(user.id), { user, time: now.toISOString() });
	const active = [...byUser.entries()].filter(
		([, session]) => now.getTime() - new Date(session.time).getTime() <= 10_000,
	);
	sessions.set(analysisRid, new Map(active));
	return active.map(([, session]) => session);
};

const svc: Service = {
	name: "quiverApi",
	prefix: "/quiver/api",
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice("/quiver/api".length);
		const job = await jobRoute(rest, method, body);
		if (job) return job;
		if (
			method === "POST" &&
			rest.startsWith("/user-configuration-service/v1/")
		) {
			const request = await body();
			if (
				!request || !["USER_PREFERENCES", "ANALYSIS_SETTINGS"].includes(request.configType)
			)
				return conjureErrorResponse("INVALID_ARGUMENT");
			const key = `${currentUser().id}:${request.configType}`;
			if (rest.endsWith("/getUserConfiguration")) {
				const stored = await kvGet<StoredData>("quiver", "data");
				return json({ userSettings: stored?.configurations[key] });
			}
			if (rest.endsWith("/setUserConfiguration")) {
				data.configurations[key] = request.configuration;
				await persist();
				return new Response(null, { status: 204 });
			}
		}
		if (
			method === "POST" &&
			([
				"/analysis/v1/create",
				"/analysis/v1/create-autosaved",
				"/state/v1",
			].includes(rest) ||
				rest.startsWith("/analysis/v1/update/"))
		) {
			const request = await body();
			if (!validateStateValue(request.value))
				return conjureErrorResponse("INVALID_ARGUMENT");
			const creating = rest.startsWith("/analysis/v1/create");
			const rid = creating
				? `ri.quiver.main.analysis.${crypto.randomUUID()}`
				: (request.analysisRid ?? rest.split("/").at(-1));
			if (!creating && !data.analyses[rid]) return notFound(rid);
			if (creating) {
				const parent = request.parentRid ?? request.contextRid;
				if (typeof parent === "string") await assertAccess(parent, WRITE);
			} else await assertAccess(rid, WRITE);
			const id = crypto.randomUUID();
			const timestamp = new Date().toISOString();
			data.states[id] = {
				id,
				analysisRid: rid,
				value: request.value,
				prevKey: request.prevKey ?? request.prevStateId,
				readTimestamp: timestamp,
				createdBy: me.id,
				version:
					rest === "/state/v1"
						? 0
						: (data.analyses[rid]?.history.length ?? 0) + 1,
			};
			if (creating) {
				const resource: Resource = {
					rid,
					name: request.name ?? "New Quiver Analysis",
					type: "quiver-analysis",
					parent:
						request.parentRid ??
						request.contextRid ??
						"ri.compass.main.folder.home",
					createdBy: me.id,
					createdAt: timestamp,
					updatedAt: timestamp,
				};
				resources.push(resource);
				data.analyses[rid] = { rid, stateId: id, history: [id], resource };
			} else if (rest !== "/state/v1") {
				const analysis = data.analyses[rid];
				const base = savedAncestor(analysis, data.states[id].prevKey);
				analysis.stateId = id;
				analysis.history.push(id);
				analysis.resource.updatedAt = timestamp;
				const head = analysis.history.at(-2);
				if (base && head && base !== head) {
					const mergedId = crypto.randomUUID();
					data.states[mergedId] = {
						...data.states[id],
						id: mergedId,
						prevKey: id,
						value: mergeQuiverStates(
							data.states[base].value,
							data.states[head].value,
							request.value,
						),
						version: data.states[id].version + 1,
					};
					analysis.stateId = mergedId;
					analysis.history.push(mergedId);
				}
			}
			await persist();
			return json(
				rest === "/state/v1" ? data.states[id] : { rid, stateId: id },
			);
		}
		if (rest.startsWith("/analysis/v1/")) {
			const rid = rest.split("/").at(-1) ?? "";
			const analysis = data.analyses[rid];
			if (!analysis) return notFound(rid);
			if (method === "POST" && rest.startsWith("/analysis/v1/access/"))
				return json({ permissions: await can(currentUser().id, rid, "compass:edit") ? "WRITE" : "READ" });
			if (
				method === "POST" &&
				rest.startsWith("/analysis/v1/getTranslatedAnalysis/")
			)
				return json({ stateValue: latestState(analysis) });
			if (method === "GET" && rest.startsWith("/analysis/v1/state/"))
				return json(latestState(analysis));
			if (method === "POST" && rest.startsWith("/analysis/v1/session/"))
				return json(refreshQuiverAnalysisSession(rid));
			if (
				method === "POST" &&
				rest.startsWith("/analysis/v1/analysisHistory/")
			) {
				const request = await body();
				const history = analysis.history
					.map((key, index) => ({
						stateKey: key,
						version: index + 1,
						timestamp: data.states[key].readTimestamp,
						writtenTimestamp: data.states[key].readTimestamp,
						userId: data.states[key].createdBy ?? analysis.resource.createdBy,
					}))
					.filter(
						(entry) =>
							request.version == null || entry.version <= request.version,
					);
				return json({
					history: history.slice(
						-Math.max(1, Math.min(100, Number(request.size) || 100)),
					),
				});
			}
		}
		const saveTranslated = rest.match(
			/^\/state\/v1\/saveTranslatedState\/([^/]+)$/,
		);
		if (saveTranslated && method === "POST") {
			const previous = data.states[saveTranslated[1]];
			if (!previous) return notFound(saveTranslated[1]);
			await assertAccess(previous.analysisRid, WRITE);
			const request = await body();
			const stateValue = request.stateValue ?? request;
			if (!validateStateValue(stateValue.value))
				return conjureErrorResponse("INVALID_ARGUMENT");
			const id = crypto.randomUUID();
			data.states[id] = {
				id,
				analysisRid: previous.analysisRid,
				value: stateValue.value,
				prevKey: previous.id,
				readTimestamp: new Date().toISOString(),
				createdBy: me.id,
				version: 0,
			};
			await persist();
			return json({ stateValue: data.states[id] });
		}
		if (
			(method === "GET" && /^\/state\/v1\/[^/]+$/.test(rest)) ||
			(method === "POST" && /^\/state\/v1\/getTranslatedState\/[^/]+$/.test(rest))
		) {
			const stored = await kvGet<StoredData>("quiver", "data");
			const state = stored?.states[rest.split("/").at(-1) ?? ""];
			if (state) await assertAccess(state.analysisRid, READ);
			return state
				? json(
						rest.includes("getTranslatedState") ? { stateValue: state } : state,
					)
				: notFound(rest);
		}
		if (rest === "/artifacts/v1" && method === "POST") {
			const request = await body();
			if (typeof request.name !== "string" || !request.metadata?.type)
				return conjureErrorResponse("INVALID_ARGUMENT");
			if (typeof request.parent?.folderRid === "string") await assertAccess(request.parent.folderRid, WRITE);
			if (typeof request.analysisRid === "string") await assertAccess(request.analysisRid, READ);
			const id = `ri.quiver.main.artifact.${crypto.randomUUID()}`;
			const now = new Date().toISOString();
			const resource: Resource = {
				rid: id,
				name: request.name,
				type: "quiver-dashboard" as Resource["type"],
				parent: request.parent?.folderRid ?? "ri.compass.main.folder.home",
				createdBy: me.id,
				createdAt: now,
				updatedAt: now,
			};
			artifactHeaders.set(id, {
				resource,
				metadata: request.metadata,
				analysisRid: request.analysisRid,
			});
			resources.push(resource);
			await persist();
			return json({ id });
		}
		const updateHeader = rest.match(/^\/artifacts\/v1\/([^/]+)\/header$/);
		if (updateHeader && method === "PUT") {
			const header = artifactHeaders.get(updateHeader[1]);
			if (!header) return notFound(updateHeader[1]);
			await assertAccess(updateHeader[1], WRITE);
			const request = await body();
			if (!request?.metadata?.type)
				return conjureErrorResponse("INVALID_ARGUMENT");
			header.metadata = request.metadata;
			if (typeof request.visibility === "string")
				header.visibility = request.visibility;
			header.resource.updatedAt = new Date().toISOString();
			await persist();
			return new Response(null, { status: 204 });
		}
		const publish = rest.match(/^\/artifacts\/v1\/([^/]+)\/publish$/);
		if (publish && method === "POST") {
			const header = artifactHeaders.get(publish[1]);
			if (!header) return notFound(publish[1]);
			await assertAccess(publish[1], WRITE);
			const request = await body();
			if (!request.value?.type)
				return conjureErrorResponse("INVALID_ARGUMENT");
			const version = String(
				artifacts.filter((artifact) => artifact.artifactRid === publish[1])
					.length + 1,
			);
			artifacts.push({
				artifactRid: publish[1],
				artifactVersion: version,
				metadata: header.metadata,
				value: request.value,
				provenance: request.provenance,
				analysisRid: header.analysisRid,
				authorUserId: me.id,
				writeTimestamp: new Date().toISOString(),
				...(typeof request.comment === "string" ? { comment: request.comment } : {}),
			});
			header.resource.updatedAt = new Date().toISOString();
			await persist();
			return json({ version });
		}
		const versionProvenance = rest.match(/^\/artifacts\/v1\/([^/]+)\/version\/([^/]+)\/provenance$/);
		if (versionProvenance && method === "PUT") {
			const artifact = artifacts.find((item) => item.artifactRid === versionProvenance[1] && item.artifactVersion === versionProvenance[2]);
			if (!artifact) return notFound(versionProvenance[1]);
			await assertAccess(versionProvenance[1], WRITE);
			artifact.provenance = await body();
			await persist();
			return new Response(null, { status: 204 });
		}
		const versionMetadata = rest.match(
			/^\/artifacts\/v1\/([^/]+)\/version\/([^/]+)\/metadata$/,
		);
		if (versionMetadata && method === "PUT") {
			const artifact = artifacts.find(
				(artifact) =>
					artifact.artifactRid === versionMetadata[1] &&
					artifact.artifactVersion === versionMetadata[2],
			);
			if (!artifact) return notFound(versionMetadata[1]);
			await assertAccess(versionMetadata[1], WRITE);
			artifact.analysisVersion = (await body()).analysisVersion;
			await persist();
			return json({});
		}
		if (method !== "GET") return undefined;
		const segments = path
			.slice("/quiver/api".length)
			.split("/")
			.filter(Boolean);
		const [ns, ver, rid, area, version] = segments;
		if (ns !== "artifacts" || ver !== "v1" || !rid) return undefined;

		const forRid = artifacts.filter((a) => a.artifactRid === rid);

		if (segments.length === 3) {
			const latest = forRid.at(-1);
			if (!latest) return notFound(rid);
			return json({ artifact: versionedView(latest) });
		}

		if (area === "history" && segments.length === 4) {
			const resource = byRid(rid);
			const limit = Number(url.searchParams.get("maxNumVersions") ?? "") || forRid.length;
			const newest = Number(url.searchParams.get("maximumArtifactVersion") ?? "") || Number.POSITIVE_INFINITY;
			return json({
				artifactVersions: forRid
					.filter((artifact) => Number(artifact.artifactVersion) <= newest)
					.reverse()
					.slice(0, limit)
					.map((artifact) => ({
						version: Number(artifact.artifactVersion),
						authorUserId: artifact.authorUserId ?? resource?.createdBy,
						writeTimestamp: artifact.writeTimestamp ?? resource?.createdAt,
						comment: artifact.comment,
						analysisVersion: artifact.analysisVersion,
					})),
			});
		}

		if (area === "versions" && segments.length === 5) {
			const match = forRid.find((a) => a.artifactVersion === version);
			if (!match) return notFound(rid);
			return json(versionedView(match));
		}

		return undefined;
	},
};

export default svc;

export const quiverResource: Service = {
	name: "quiverResource",
	prefix: "/compass/api/resources",
	handle: async ({ path, method, body }) => {
		const match = path.match(
			/^\/compass\/api\/resources\/(ri\.quiver\.main\.analysis\.[^/]+)\/name$/,
		);
		if (method !== "POST" || !match) return undefined;
		const analysis = data.analyses[match[1]];
		if (!analysis) return notFound(match[1]);
		const request = await body();
		if (typeof request.name !== "string" || !request.name.trim())
			return conjureErrorResponse("INVALID_ARGUMENT");
		if (!renameQuiverAnalysis(match[1], request.name))
			return conjureErrorResponse("INVALID_ARGUMENT");
		return new Response(null, { status: 204 });
	},
};

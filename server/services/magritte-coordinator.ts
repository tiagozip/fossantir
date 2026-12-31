import { kvGet, kvSet, kvWriter, pg, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { assertCanCreateSources } from "../lib/source-creation-settings";
import { AccessDeniedError, authorize, READ, WRITE } from "../lib/access";
import { getUser } from "../lib/accounts";
import { assertSecretRefsReadable } from "../lib/secret-access";
import { conjureErrorResponse, permissionDenied, resourceNotFound } from "../lib/conjure";
import { getKind, listKinds, type Row } from "../lib/connectors";
import { stringifyCsv } from "../lib/csv";
import { capabilitiesOf, familyKinds } from "../lib/family/core";
import "../lib/family/kinds";
import {
	deleteCredential,
	getCredential,
	putCredential,
} from "../lib/credentials";
import {
	branches,
	type Field,
	files,
	me,
	notifyTransactionCommit,
	now,
	resources,
	scheduleFlush,
	schemas,
	transactions,
} from "../lib/store";
import { isSecretRef, resolveSecret } from "../query/connections";
import { json, type Service } from "../router";
import { metricMetadataFor, recordMetricBatch } from "./foundry-telemetry-service";
import { isCdataSourceAuthenticated } from "./oauth2-clients";
import { handleExtractStore, readableExtracts } from "./_magritte-extract-store";
import { handleTunnelAgent } from "./secure-tunnels";
import { type Agent, canManageAgent, handleAgentInfo, handleBootvisor } from "./_magritte-agents";
import { setTunnelAgentOwnerResolver } from "./on-prem-proxy";
import { handleExternalStacks, handleExternalStackSharing } from "./_magritte-external-stacks";
import { handleSourceStore, sourceDescription, visibleSources } from "./_magritte-source-store";

type Credential = {
	credentialId: string;
	name: string;
	description: string;
	parentRid: string | null;
	temporary: boolean;
	secrets: Record<string, unknown>;
	secretNames?: string[];
	accessGrant?: { digest: string; expiresAt: number };
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

const rawCredentials: Credential[] =
	(await kvGet<Credential[]>("magritte-coordinator", "credentials")) ?? [];

const credentials: Credential[] = [];
let migratedCredentials = false;
for (const item of rawCredentials) {
	const storedSecrets = getCredential<Record<string, unknown>>(
		"magritte-credential",
		item.credentialId,
	);
	const legacySecrets =
		item.secrets && Object.keys(item.secrets).length > 0
			? item.secrets
			: undefined;
	if (!storedSecrets && legacySecrets) {
		await putCredential("magritte-credential", item.credentialId, legacySecrets);
		migratedCredentials = true;
	}
	const secrets = storedSecrets ?? legacySecrets ?? {};
	credentials.push({
		...item,
		secrets,
		secretNames: item.secretNames ?? Object.keys(secrets),
	});
}

const save = kvWriter("magritte-coordinator", "credentials", () =>
	credentials.map((c) => ({
		...c,
		secrets: {},
		secretNames: Object.keys(c.secrets),
	})),
);
if (migratedCredentials) await save();

export type ExtractRunner = {
	kind: string;
	config: Record<string, unknown>;
	credentialId?: string;
	mode: "snapshot" | "append";
	cursorColumn?: string;
};

export type ExtractRecord = {
	rid: string;
	name: string;
	sourceRid: string;
	datasetRid: string;
	tableName: string;
	createdAt: string;
	runner?: ExtractRunner;
	cdcStreamingExtractConfig?: Record<string, unknown>;
	extractConfig?: Record<string, unknown>;
	branchName?: string;
	createdBy?: string;
};

export type RunStatus = "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELED";

export type ExtractRun = {
	runId: string;
	extractRid: string;
	status: RunStatus;
	startedAt: string;
	finishedAt: string | null;
	rowCount: number;
	fileCount: number;
	transactionRid: string | null;
	cursor: string | null;
	error: string | null;
	logs: string[];
};

type ExtractState = { cursor: string | null; rowsSeen: number };

const extracts: ExtractRecord[] =
	(await kvGet<ExtractRecord[]>("magritte-coordinator", "extracts")) ?? [];

const saveExtracts = kvWriter("magritte-coordinator", "extracts", () => extracts);

const runs: ExtractRun[] =
	(await kvGet<ExtractRun[]>("magritte-coordinator", "runs")) ?? [];
const states: Record<string, ExtractState> =
	(await kvGet<Record<string, ExtractState>>("magritte-coordinator", "states")) ?? {};

for (const run of runs) {
	if (run.status !== "RUNNING") continue;
	run.status = "FAILED";
	run.finishedAt = now();
	run.error = "interrupted by a server restart";
	run.logs.push(`${run.finishedAt} run interrupted by a server restart`);
}

const saveRuns = kvWriter("magritte-coordinator", "runs", () => runs);
const saveStates = kvWriter("magritte-coordinator", "states", () => states);

const canceled = new Set<string>();
const active = new Map<string, Promise<ExtractRun>>();

export const registerExtract = (extract: ExtractRecord) => {
	const existing = extracts.find((item) => item.rid === extract.rid);
	if (existing) Object.assign(existing, extract);
	else extracts.push(extract);
	saveExtracts();
};

const extractView = (extract: ExtractRecord) => ({
	__typename: "MagritteExtract",
	...extract,
	extractName: extract.name,
	datasetId: extract.datasetRid,
	sourceId: extract.sourceRid,
	extractConfig: extract.extractConfig ?? {
		sourceAdapter: {
			type: "magritte-sap-source-adapter",
			sapType: "table",
			obj: extract.tableName,
		},
	},
	metadata: {
		rid: extract.rid,
		name: extract.name,
		_id: `magritte-extract-metadata:${extract.rid}`,
	},
	source: { rid: extract.sourceRid, _id: `magritte-source:${extract.sourceRid}` },
	dataset: {
		rid: extract.datasetRid,
		_id: `catalog-dataset:${extract.datasetRid}`,
	},
	_id: `magritte-extract:${extract.rid}`,
});

const numeric = (value: unknown) => {
	const text = String(value ?? "").trim();
	return text !== "" && !Number.isNaN(Number(text)) ? Number(text) : undefined;
};

const compareCursor = (a: unknown, b: unknown) => {
	const left = numeric(a);
	const right = numeric(b);
	if (left !== undefined && right !== undefined) return left - right;
	return String(a ?? "").localeCompare(String(b ?? ""));
};

const inferType = (values: Array<string | number | boolean | null>) => {
	const present = values
		.filter((value) => value !== null && value !== "")
		.map((value) => String(value).trim());
	if (present.length === 0) return "STRING";
	if (present.every((value) => /^-?\d+$/.test(value))) return "INTEGER";
	if (present.every((value) => value === "true" || value === "false"))
		return "BOOLEAN";
	if (present.every((value) => !Number.isNaN(Number(value)))) return "DOUBLE";
	return "STRING";
};

const fieldsOf = (rows: Row[]): Field[] => {
	const names = [...new Set(rows.flatMap((row) => Object.keys(row)))];
	return names.map((name) => {
		const column = rows.map((row) => row[name] ?? null);
		return {
			name,
			type: inferType(column),
			nullable: column.some((value) => value === null || value === ""),
		};
	});
};

const resolveConfig = (runner: ExtractRunner) => {
	const kind = getKind(runner.kind);
	if (!kind) throw new Error(`unknown connector kind: ${runner.kind}`);
	const config: Record<string, unknown> = { ...runner.config };
	const secretKeys = kind.configFields.filter((f) => f.secret).map((f) => f.key);
	for (const key of secretKeys) {
		const value = config[key];
		if (value === undefined || value === null || value === "") continue;
		if (!isSecretRef(value))
			throw new Error(`${key} must be a secret reference or come from a credential`);
		config[key] = resolveSecret(value);
	}
	if (runner.credentialId) {
		const credential = credentials.find((c) => c.credentialId === runner.credentialId);
		if (!credential) throw new Error(`credential ${runner.credentialId} not found`);
		for (const [key, value] of Object.entries(credential.secrets))
			config[key] = value;
	}
	return { kind, config };
};

const datasetFolder = "ri.compass.main.folder.datasets";

const commitRows = (
	extract: ExtractRecord,
	rows: Row[],
	mode: ExtractRunner["mode"],
	existing: boolean,
) => {
	const datasetRid = extract.datasetRid;
	const stamp = now();
	const incoming = fieldsOf(rows);
	const append = mode === "append" && existing;
	const previous = append
		? (schemas.find((x) => x.datasetRid === datasetRid && x.branchId === "master")?.fields ?? [])
		: [];
	const fields = append
		? [
				...previous,
				...incoming
					.filter((f) => !previous.some((p) => p.name === f.name))
					.map((f) => ({ ...f, nullable: true })),
			]
		: incoming;
	if (!resources.some((x) => x.rid === datasetRid))
		resources.push({
			rid: datasetRid,
			name: extract.name,
			type: "dataset",
			parent: datasetFolder,
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
			description: "written by a magritte extract",
		});
	if (!branches.some((x) => x.datasetRid === datasetRid && x.id === "master"))
		branches.push({
			id: "master",
			rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
			datasetRid,
			parentBranchId: null,
			createdAt: stamp,
		});
	const resource = resources.find((x) => x.rid === datasetRid);
	if (resource) resource.updatedAt = stamp;
	if (!append)
		for (let i = files.length - 1; i >= 0; i--)
			if (files[i].datasetRid === datasetRid) files.splice(i, 1);
	const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	transactions.push({
		rid: transactionRid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: append ? "APPEND" : "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});
	const csv = stringifyCsv([
		fields.map((f) => f.name),
		...rows.map((row) => fields.map((f) => String(row[f.name] ?? ""))),
	]);
	files.push({
		path: `part-${transactionRid.split(".").pop()}.csv`,
		datasetRid,
		transactionRid,
		sizeBytes: Buffer.byteLength(csv),
		content: csv,
	});
	for (let i = schemas.length - 1; i >= 0; i--)
		if (schemas[i].datasetRid === datasetRid) schemas.splice(i, 1);
	schemas.push({ datasetRid, branchId: "master", fields });
	notifyTransactionCommit(datasetRid);
	scheduleFlush();
	return transactionRid;
};

const execute = async (extract: ExtractRecord, run: ExtractRun) => {
	const log = (message: string) => run.logs.push(`${now()} ${message}`);
	const runner = extract.runner;
	if (!runner) throw new Error("extract has no runner configuration");
	log(`starting ${runner.mode} run with connector ${runner.kind}`);
	const { kind, config } = resolveConfig(runner);
	const pulled = await kind.pull(config);
	log(`source returned ${pulled.length} rows`);
	if (canceled.has(run.runId)) return;
	const state = states[extract.rid] ?? { cursor: null, rowsSeen: 0 };
	let rows = pulled;
	if (runner.mode === "append") {
		if (runner.cursorColumn) {
			const column = runner.cursorColumn;
			const watermark = state.cursor;
			rows =
				watermark === null
					? pulled
					: pulled.filter((row) => compareCursor(row[column], watermark) > 0);
			log(`cursor ${column} > ${watermark ?? "(none)"} kept ${rows.length} rows`);
		} else if (pulled.length >= state.rowsSeen) {
			rows = pulled.slice(state.rowsSeen);
			log(`skipped ${state.rowsSeen} rows already extracted`);
		} else {
			log("source shrank below the extracted row count, rereading everything");
		}
	}
	run.cursor = state.cursor;
	if (runner.cursorColumn) {
		const column = runner.cursorColumn;
		for (const row of rows) {
			const value = row[column];
			if (value === null || value === undefined) continue;
			if (run.cursor === null || compareCursor(value, run.cursor) > 0)
				run.cursor = String(value);
		}
	}
	if (rows.length === 0 && runner.mode === "append") {
		log("no new rows, nothing committed");
		states[extract.rid] = { cursor: run.cursor, rowsSeen: pulled.length };
		return;
	}
	const existing = transactions.some(
		(t) => t.datasetRid === extract.datasetRid && t.status === "COMMITTED",
	);
	run.transactionRid = commitRows(extract, rows, runner.mode, existing);
	run.rowCount = rows.length;
	run.fileCount = 1;
	states[extract.rid] = { cursor: run.cursor, rowsSeen: pulled.length };
	log(`committed ${rows.length} rows in ${run.transactionRid}`);
};

export const runExtract = (extractRid: string): Promise<ExtractRun> => {
	const running = active.get(extractRid);
	if (running) return running;
	const extract = extracts.find((item) => item.rid === extractRid);
	if (!extract) throw new Error(`extract ${extractRid} not found`);
	const run: ExtractRun = {
		runId: crypto.randomUUID(),
		extractRid,
		status: "RUNNING",
		startedAt: now(),
		finishedAt: null,
		rowCount: 0,
		fileCount: 0,
		transactionRid: null,
		cursor: null,
		error: null,
		logs: [],
	};
	runs.push(run);
	saveRuns();
	const done = (async () => {
		try {
			await execute(extract, run);
			run.status = canceled.has(run.runId) ? "CANCELED" : "SUCCEEDED";
		} catch (error) {
			run.status = "FAILED";
			run.error = (error as Error).message;
			run.logs.push(`${now()} run failed: ${run.error}`);
		}
		if (run.status === "CANCELED")
			run.logs.push(`${now()} run canceled before commit`);
		canceled.delete(run.runId);
		run.finishedAt = now();
		active.delete(extractRid);
		saveRuns();
		saveStates();
		return run;
	})();
	active.set(extractRid, done);
	return done;
};

export const cancelRun = (runId: string) => {
	const run = runs.find((item) => item.runId === runId);
	if (run?.status !== "RUNNING") return run;
	canceled.add(runId);
	return run;
};

export const runsOf = (extractRid: string) =>
	runs.filter((run) => run.extractRid === extractRid);

export const dataConnectionExtracts = () => extracts;

const notFound = (name: string) =>
	json({ errorCode: "NOT_FOUND", errorName: name }, { status: 404 });


const emptyMap = () => json({});

export type SourceRecord = {
	rid: string;
	name: string;
	description: string;
	parentRid: string | null;
	sourceType: string;
	config: Record<string, unknown>;
	runtimePlatform?: unknown;
	apiName?: string;
	displayOptions?: unknown;
	agentRids: string[];
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

type Restart = { phase: "draining" | "stopping" | "starting" | "success" | "failed"; initiated: string; userId: string };
const restartView = (restart?: Restart) => restart ? { type: restart.phase, [restart.phase]: { initiated: restart.initiated, userId: restart.userId } } : { type: "idle", idle: {} };

type AgentRecord = Agent & {
	restart?: Restart;
	bootvisorConfiguration?: Record<string, unknown>;
	banned?: boolean;
	telemetry?: { containerRid: string; sessionId: string };
};

export const sources: SourceRecord[] =
	(await kvGet<SourceRecord[]>("magritte-coordinator", "sources")) ?? [];
export const saveSources = kvWriter("magritte-coordinator", "sources", () => sources);
export const magritteSourceOf = (rid: string) => sources.find((source) => source.rid === rid);
type StreamingExtract = {
	rid: string;
	sourceId: string;
	config: Record<string, unknown>;
	sdk: "legacy" | "new";
	createdBy?: string;
};
const streamingExtracts: StreamingExtract[] =
	(await kvGet<StreamingExtract[]>("magritte-coordinator", "streaming-extracts")) ?? [];
const saveStreamingExtracts = kvWriter(
	"magritte-coordinator",
	"streaming-extracts",
	() => streamingExtracts,
);
const streamingView = (extract: StreamingExtract) => ({
	...extract.config,
	rid: extract.rid,
	streamingExtractRid: extract.rid,
	sourceId: extract.sourceId,
	sdk: extract.sdk,
});
const agents: AgentRecord[] =
	(await kvGet<AgentRecord[]>("magritte-coordinator", "agents")) ?? [];
const saveAgents = kvWriter("magritte-coordinator", "agents", () => agents);
setTunnelAgentOwnerResolver((agentId) => agents.find((agent) => agent.rid === agentId)?.createdBy);

const runningOnAgent = (agentId: string) => {
	const sourceRids = new Set(sources.filter((source) => source.agentRids.includes(agentId)).map((source) => source.rid));
	const extractRids = new Set(extracts.filter((item) => sourceRids.has(item.sourceRid)).map((item) => item.rid));
	return runs.filter((run) => run.status === "RUNNING" && extractRids.has(run.extractRid));
};

const staleAfterMs = 7 * 24 * 3600 * 1000;
const health = (agent: AgentRecord, timeoutMs: number) => {
	const online = !agent.disabled && !agent.banned && agent.lastHeartbeat !== null && Date.now() - Date.parse(agent.lastHeartbeat) < timeoutMs;
	const message = online ? null : agent.banned ? "Agent is banned" : agent.disabled ? "Agent is disabled" : "No heart beat received";
	const component = { type: "AGENT", state: online ? "HEALTHY" : "ERROR", message };
	return { status: online ? "HEALTHY" : "UNHEALTHY", message, lastHeartbeat: agent.lastHeartbeat, updateTime: agent.lastHeartbeat, subservices: { agent: [component], explorer: [component] } };
};

const syncView = (extract: ExtractRecord) => {
	const last = runsOf(extract.rid).at(-1);
	return {
		rid: extract.rid,
		syncRid: extract.rid,
		name: extract.name,
		sourceRid: extract.sourceRid,
		datasetRid: extract.datasetRid,
		tableName: extract.tableName,
		createdAt: extract.createdAt,
		mode: extract.runner?.mode ?? "snapshot",
		lastRun: last ? { ...last, logs: undefined } : null,
		status: last?.status ?? "NEVER_RUN",
	};
};

const sourceStatus = (source: SourceRecord) => {
	const cdata = source.rid.includes("cdata") || source.sourceType === "cdata";
	if (cdata && !isCdataSourceAuthenticated(source.rid))
		return { status: "UNHEALTHY", errors: ["CData OAuth authentication required"] };
	const failed = extracts
		.filter((item) => item.sourceRid === source.rid)
		.map((item) => runsOf(item.rid).at(-1))
		.filter((run) => run?.status === "FAILED");
	if (failed.length > 0)
		return {
			status: "DEGRADED",
			errors: failed.map((run) => run?.error ?? "sync failed"),
		};
	return { status: "HEALTHY", errors: [] as string[] };
};

const lastSuccessOf = (sourceRid: string) =>
	extracts
		.filter((item) => item.sourceRid === sourceRid)
		.flatMap((item) => runsOf(item.rid))
		.filter((run) => run.status === "SUCCEEDED")
		.map((run) => run.finishedAt ?? run.startedAt)
		.sort()
		.at(-1) ?? null;

const sourceView = (source: SourceRecord) => ({
	rid: source.rid,
	sourceRid: source.rid,
	name: source.name,
	displayName: source.name,
	description: source.description,
	parentRid: source.parentRid,
	sourceType: source.sourceType,
	type: source.sourceType,
	agentRids: source.agentRids,
	syncCount: extracts.filter((item) => item.sourceRid === source.rid).length,
	lastSuccessfulSync: lastSuccessOf(source.rid),
	health: sourceStatus(source).status,
	createdBy: source.createdBy,
	createdAt: source.createdAt,
	updatedAt: source.updatedAt,
});

const agentView = (agent: AgentRecord) => ({
	rid: agent.rid,
	name: agent.name,
	host: agent.host,
	createdAt: agent.createdAt,
	lastHeartbeat: agent.lastHeartbeat,
	agentRid: agent.rid,
	username: agent.name,
	agentUsername: agent.name,
	agentVersion: typeof agent.version === "string" ? agent.version : null,
	status: agent.lastHeartbeat ? "HEALTHY" : "UNKNOWN",
	sourceRids: sources
		.filter((source) => source.agentRids.includes(agent.rid))
		.map((source) => source.rid),
});

const page = <T>(items: T[], query: URLSearchParams) => {
	const size = Math.max(1, Math.min(500, Number(query.get("pageSize")) || 100));
	const start = Math.max(0, Number(query.get("pageToken")) || 0);
	const values = items.slice(start, start + size);
	const next = start + size < items.length ? String(start + size) : null;
	return json({ values, data: values, nextPageToken: next, totalCount: items.length });
};

const sourceNotFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "MagritteSourceStore:SourceNotFound",
			parameters: { sourceRid: rid },
		},
		{ status: 404 },
	);

const createSource = async (req: Record<string, unknown>) => {
	await assertCanCreateSources();
	const source = (req.source ?? req.config ?? {}) as Record<string, unknown>;
	await assertSecretRefsReadable(source, "ri.magritte.main.source");
	const created = now();
	const record: SourceRecord = {
		rid: `ri.magritte.main.source.${crypto.randomUUID()}`,
		name: String(req.name ?? req.displayName ?? "Untitled source"),
		description: String(req.description ?? ""),
		parentRid: (req.parentRid ?? req.parentFolderRid ?? null) as string | null,
		sourceType: String(source.type ?? req.sourceType ?? req.type ?? "directory"),
		config: source,
		runtimePlatform: req.runtimePlatform ?? { type: "cloud", cloud: {} },
		apiName: typeof req.apiName === "string" ? req.apiName : undefined,
		displayOptions: req.displayOptions,
		agentRids: Array.isArray(req.agentRids) ? (req.agentRids as string[]) : [],
		createdBy: currentUser().id,
		createdAt: created,
		updatedAt: created,
	};
	sources.push(record);
	await saveSources();
	return record;
};

const mayRunExtract = async (extract: ExtractRecord) => {
	if (currentUser().isAdmin) return true;
	const source = sources.find((item) => item.rid === extract.sourceRid);
	if (source && !ownsSource(source)) return false;
	return !extract.datasetRid || (await authorize(extract.datasetRid, WRITE)).allowed;
};
const mayReadExtract = async (extract: ExtractRecord) => {
	if (currentUser().isAdmin) return true;
	const source = sources.find((item) => item.rid === extract.sourceRid);
	if (source) return ownsSource(source);
	return !extract.datasetRid || (await authorize(extract.datasetRid)).allowed;
};
const ownsSource = (source: SourceRecord) => currentUser().isAdmin || source.createdBy === currentUser().id;
const mayUseStreamingSource = (sourceId: string) => {
	const source = sources.find((item) => item.rid === sourceId);
	return !source || ownsSource(source);
};
const ownsStreamingExtract = (extract: StreamingExtract) => {
	const source = sources.find((item) => item.rid === extract.sourceId);
	return currentUser().isAdmin || extract.createdBy === currentUser().id || (!!source && ownsSource(source));
};

const referencesId = (value: unknown, rid: string): boolean => {
	if (value === rid) return true;
	if (Array.isArray(value)) return value.some((entry) => referencesId(entry, rid));
	if (value && typeof value === "object") return Object.entries(value).some(([key, entry]) => key === rid || referencesId(entry, rid));
	return false;
};

const sourceTypes = () =>
	json({
		directory: {
			name: "Directory based source",
			description: "",
			capabilities: [],
			syncs: {},
			exports: {},
		},
		...Object.fromEntries(
			listKinds().map((kind) => [
				kind.id,
				{
					name: kind.name,
					description: kind.description,
					capabilities: [],
					syncs: {},
					exports: {},
				},
			]),
		),
		...Object.fromEntries(
			familyKinds().map((kind) => [
				kind.id,
				{
					name: kind.name,
					description: kind.description,
					capabilities: capabilitiesOf(kind),
					syncs: {},
					exports: {},
				},
			]),
		),
	});

const info = (c: Credential) => ({
	id: c.credentialId,
	credentialId: c.credentialId,
	name: c.name,
	description: c.description,
	parentRid: c.parentRid,
	temporary: c.temporary,
	secretNames: Object.keys(c.secrets),
	createdBy: c.createdBy,
	createdAt: c.createdAt,
	updatedAt: c.updatedAt,
});

const digestKey = (key: string) => new Bun.CryptoHasher("sha256").update(key).digest("hex");
const credentialMissing = () => notFound("NamedCredential:NotFound");
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const recordBody = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const prefix = "/magritte-coordinator/api";

type StoredTask = { jobSpecRid: string; sourceId: string };

const validTask = (input: unknown): input is StoredTask => {
	if (!input || typeof input !== "object") return false;
	const task = input as Partial<StoredTask>;
	return typeof task.jobSpecRid === "string" && task.jobSpecRid.length > 0 &&
		typeof task.sourceId === "string" && task.sourceId.length > 0;
};

const normalizeTask = (input: unknown): StoredTask | undefined => {
	if (validTask(input)) return input;
	if (!recordBody(input) || !recordBody(input.inputs) || !recordBody(input.outputs) || typeof input.branch !== "string" || !recordBody(input.taskConfig)) return undefined;
	const sources = Object.values(input.inputs).filter((value) => recordBody(value) && value.inputType === "magritte-source");
	const source = sources[0];
	const outputs = Object.values(input.outputs);
	if (sources.length !== 1 || !recordBody(source) || typeof source.rid !== "string" || !source.rid || !outputs.length || outputs.some((value) => !recordBody(value) || typeof value.rid !== "string" || !value.rid)) return undefined;
	const identity = JSON.stringify([source.rid, input.branch, outputs.map((value) => (value as Record<string, unknown>).rid).sort()]);
	return { ...input, sourceId: source.rid, jobSpecRid: `ri.build2.main.job-spec.${digestKey(identity)}` };
};

const putTask = (task: StoredTask) => pg`insert into magritte_tasks (job_spec_rid, source_id, task)
	values (${task.jobSpecRid}, ${task.sourceId}, ${task})
	on conflict (job_spec_rid) do update set source_id = excluded.source_id, task = excluded.task`;

const mayUseTaskSource = async (sourceId: string, operation: string) => {
	const source = magritteSourceOf(sourceId);
	if (source && !ownsSource(source)) return false;
	return (await authorize(sourceId, operation)).allowed;
};

const mayConnectExtract = async (sourceRid: string, datasetRid: string) =>
	(await mayUseTaskSource(sourceRid, READ)) && (await authorize(datasetRid, WRITE)).allowed;

const mayPutTasks = async (tasks: StoredTask[]) => {
	const stored = await pg`select distinct source_id from magritte_tasks where job_spec_rid = any(${tasks.map((task) => task.jobSpecRid)}::text[])`;
	for (const sourceId of new Set([...tasks.map((task) => task.sourceId), ...stored.map((row) => row.source_id)]))
		if (!(await mayUseTaskSource(sourceId, WRITE))) return false;
	return true;
};

const svc: Service = {
	name: "magritte-coordinator",
	prefix,
	handle: async ({ path, method, body, url, req: request }) => {
		const rest = path.slice(prefix.length);
		if (rest.startsWith("/secure-tunnels/")) return handleTunnelAgent({ method, body }, rest, agents);
		const segs = rest.split("/").filter(Boolean);
		const [head, second, third] = segs.map(decodeURIComponent);

		if (head === "agent" || (head === "agents" && ["rids", "metadata", "identity"].includes(second))) {
			const response = await handleAgentInfo({ method, body }, segs.map(decodeURIComponent), agents, saveAgents);
			if (response) return response;
		}

		if (method === "POST" && rest === "/agent/restart-states") {
			const ids = await body();
			if (!Array.isArray(ids)) return conjureErrorResponse("INVALID_ARGUMENT");
			return json(Object.fromEntries(agents.filter((agent) => ids.includes(agent.rid)).map((agent) => [agent.rid, restartView(agent.restart)])));
		}
		if (method === "POST" && head === "agent" && segs.length === 3 && ["startRestartProcess", "resetRestartProcess"].includes(third)) {
			if (!currentUser().isAdmin) return permissionDenied();
			const agent = agents.find((entry) => entry.rid === second);
			if (!agent) return resourceNotFound("Magritte:AgentNotFound", { agentRid: second });
			if (third === "resetRestartProcess") delete agent.restart;
			else {
				const drain = url.searchParams.get("restartImmediately") !== "true" && runningOnAgent(second).length > 0;
				agent.restart = { phase: drain ? "draining" : "stopping", initiated: now(), userId: currentUser().id };
			}
			await saveAgents();
			return new Response(null, { status: 204 });
		}
		if (head === "bootvisor") {
			const response = await handleBootvisor({ method, body }, segs.map(decodeURIComponent), agents, saveAgents);
			if (response) return response;
		}

		if (head === "extract-store") {
			const response = await handleExtractStore({ method, body }, segs.map(decodeURIComponent), extracts, saveExtracts, mayConnectExtract);
			if (response) return response;
		}

		if (head === "agent" && second === "telemetry" && method === "GET") {
			if (rest === "/agent/telemetry/metrics-metadata") {
				const metrics = new Map<string, { kind: string; tagKeys: string[] }>();
				for (const agent of agents) {
					for (const [name, metadata] of Object.entries(metricMetadataFor(agent.rid))) {
						const previous = metrics.get(name);
						const tagKeys = previous && previous.kind === metadata.kind
							? [...new Set([...previous.tagKeys, ...metadata.tagKeys])].sort()
							: metadata.tagKeys;
						metrics.set(name, { kind: metadata.kind, tagKeys });
					}
				}
				return json({ metrics: Object.fromEntries(metrics) });
			}
			if (segs.length !== 4 || segs[3] !== "details") return;
			const agent = agents.find(entry => entry.rid === third);
			return agent ? json({ details: agent.telemetry ?? {} }) : resourceNotFound("Magritte:AgentNotFound", { agentRid: third });
		}
		const batchHealth = rest === "/batch/agent/healthstatus";
		const agentHealth = head === "agent" && segs.length === 3 && ["healthstatus", "bannedstatus"].includes(third);
		const heartbeat = method === "POST" && ["/agent/heartbeat", "/agent/heartbeat2"].includes(rest);
		if (batchHealth || heartbeat || (method === "GET" && (agentHealth || rest === "/agent/configuration"))) {
			const configuration = (await kvGet<{ heartbeatIntervalMs: number; heartbeatTimeoutMs: number }>("magritte-coordinator", "agent-health-config")) ?? { heartbeatIntervalMs: 30000, heartbeatTimeoutMs: 120000 };
			if (rest === "/agent/configuration" && method === "GET") return json(configuration);
			if (batchHealth && ["GET", "POST"].includes(method)) {
				const ids = method === "POST" ? await body() : undefined;
				if (method === "POST" && (!Array.isArray(ids) || ids.some(id => typeof id !== "string"))) return conjureErrorResponse("INVALID_ARGUMENT");
				const requested = ids === undefined ? undefined : new Set(ids);
				return json(Object.fromEntries(agents.filter(agent => !requested || requested.has(agent.rid)).map(agent => [agent.rid, health(agent, configuration.heartbeatTimeoutMs)])));
			}
			if (heartbeat) {
				const input = await body();
				const id = input?.agentId ?? input?.agentRid;
				if (typeof id !== "string") return conjureErrorResponse("INVALID_ARGUMENT");
				const agent = agents.find(entry => entry.rid === id);
				if (!agent) return resourceNotFound("Magritte:AgentNotFound", { agentRid: id });
				if (agent.banned || !canManageAgent(agent)) return conjureErrorResponse("PERMISSION_DENIED");
				agent.lastHeartbeat = now();
				if (agent.restart?.phase === "draining" && !runningOnAgent(id).length) agent.restart.phase = "stopping";
				if (agent.restart && ["stopping", "starting"].includes(agent.restart.phase) && ["starting", "success", "failed"].includes(input.restartPhase)) agent.restart.phase = input.restartPhase;
				const telemetry = input.telemetry;
				if (typeof telemetry?.containerRid === "string" && typeof telemetry?.sessionId === "string") {
					agent.telemetry = { containerRid: telemetry.containerRid, sessionId: telemetry.sessionId };
				}
				if (Array.isArray(telemetry?.metrics)) recordMetricBatch(agent.rid, { metrics: telemetry.metrics.filter((metric: unknown) => typeof (metric as { metric?: unknown } | null)?.metric === "string") });
				await saveAgents();
				return json(health(agent, configuration.heartbeatTimeoutMs));
			}
			if (method === "GET" && agentHealth) {
				const agent = agents.find(entry => entry.rid === second);
				if (!agent) return resourceNotFound("Magritte:AgentNotFound", { agentRid: second });
				return json(third === "bannedstatus" ? { banned: agent.banned ?? false, bannedInfo: agent.banned ? [{ type: "agentBannedViaRuntimeConfig", agentBannedViaRuntimeConfig: {} }] : [] } : health(agent, configuration.heartbeatTimeoutMs));
			}
		}

		const runningForAgent = rest.match(/^\/extract-status\/agent\/([^/]+)\/running-only$/);
		if (method === "GET" && runningForAgent) {
			const agentId = decodeURIComponent(runningForAgent[1]);
			const agent = agents.find((item) => item.rid === agentId);
			if (!agent) return notFound("Magritte:AgentNotFound");
			const ownsAgent = agent.createdBy === currentUser().id;
			const visible = runningOnAgent(agentId).filter((run) => {
				const source = sources.find((item) => item.rid === extracts.find((extract) => extract.rid === run.extractRid)?.sourceRid);
				return ownsAgent || (source && ownsSource(source));
			});
			return json(visible.map((run) => ({
				trackingInfo: { runId: run.runId, extractId: run.extractRid, agentId },
				statuses: [{ reportedAt: run.startedAt, status: { type: "fetchingData", fetchingData: { message: run.logs.at(-1) ?? "" } } }],
			})));
		}

		const sapAffected = rest.match(/^\/interventions\/sap-odata\/sources\/([^/]+)\/affected-syncs$/);
		if (method === "GET" && sapAffected) {
			const sourceRid = decodeURIComponent(sapAffected[1]);
			const source = sources.find((item) => item.rid === sourceRid);
			if (!source) return sourceNotFound(sourceRid);
			const matching = extracts.filter((item) => item.sourceRid === sourceRid);
			return json({
				batchExtractRids: matching.filter((item) => item.runner?.config.streaming !== true).map((item) => item.rid),
				streamingExtractRids: [...new Set([
					...matching.filter((item) => item.runner?.config.streaming === true).map((item) => item.rid),
					...streamingExtracts.filter((item) => item.sourceId === sourceRid).map((item) => item.rid),
				])],
			});
		}

		if (head === "task-store") {
			if (second === "source-metadata" && third && segs.length === 3 && method === "POST") {
				if (!(await mayUseTaskSource(decodeURIComponent(third), WRITE))) return permissionDenied();
				await kvSet("task-store-source-metadata", decodeURIComponent(third), await body());
				return json({});
			}
			if (second === "task" && method === "POST" && segs.length === 2) {
				const input = await body();
				const task = normalizeTask(input?.task ?? input);
				if (!task) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
				if (!(await mayPutTasks([task]))) return permissionDenied();
				await putTask(task);
				return json({});
			}
			if (second === "tasks" && method === "POST" && segs.length === 2) {
				const input = await body();
				const entries = Array.isArray(input) ? input : input?.tasks;
				if (!Array.isArray(entries)) return invalid();
				const tasks = entries.map(normalizeTask).filter((task) => task !== undefined);
				if (tasks.length !== entries.length) return invalid();
				if (!(await mayPutTasks(tasks))) return permissionDenied();
				await transaction(async () => {
					for (const task of tasks) await putTask(task);
				});
				return json({});
			}
			if (second === "task" && third && segs.length === 3 && method === "DELETE") {
				const jobSpecRid = decodeURIComponent(third);
				const [stored] = await pg`select source_id from magritte_tasks where job_spec_rid = ${jobSpecRid}`;
				if (!stored) return json({});
				if (!(await mayUseTaskSource(stored.source_id, WRITE))) return permissionDenied();
				await pg`delete from magritte_tasks where job_spec_rid = ${jobSpecRid} and source_id = ${stored.source_id}`;
				return json({});
			}
			if (second === "tasks" && third === "source" && segs.length === 4 && method === "GET") {
				const sourceId = decodeURIComponent(segs[3]);
				if (!(await mayUseTaskSource(sourceId, READ))) return permissionDenied();
				const rows = await pg`select task from magritte_tasks where source_id = ${sourceId} order by job_spec_rid`;
				const tasks = rows.map((row) => row.task);
				const metadata = await kvGet("task-store-source-metadata", sourceId);
				return json({ tasks, ...(metadata === undefined ? {} : { sourceMetadata: metadata }) });
			}
		}

		if (head === "named-credentials") {
			if (
				method === "POST" &&
				second === "temporary" &&
				segs.length === 1 + 1
			) {
				const req = (await body()) ?? {};
				const credential = req.credential ?? {};
				const created = now();
				const entry: Credential = {
					credentialId: crypto.randomUUID(),
					name: req.name ?? "credential",
					description: req.description ?? "",
					parentRid: null,
					temporary: true,
					secrets: credential.secrets ?? {},
					createdBy: me.id,
					createdAt: created,
					updatedAt: created,
				};
				credentials.push(entry);
				await putCredential(
					"magritte-credential",
					entry.credentialId,
					entry.secrets,
				);
				await save();
				return json(entry.credentialId);
			}

			if (method === "POST" && second === "temporary" && segs.length === 3 && (third === "generate-one-time-access-key" || third === "make-permanent-plaintext")) {
				const req = await body();
				const entry = credentials.find(c => c.credentialId === (req?.credentialId ?? req?.temporaryCredentialId) && c.createdBy === me.id);
				if (!entry) return credentialMissing();
				if (!entry.temporary) return invalid();
				entry.temporary = false;
				entry.parentRid = req.parentRid ?? entry.parentRid;
				entry.updatedAt = now();
				const key = third === "generate-one-time-access-key" ? crypto.randomUUID() : undefined;
				if (key) entry.accessGrant = { digest: digestKey(key), expiresAt: Date.now() + 300000 };
				await save();
				return json(key ? { credentialId: entry.credentialId, oneTimeAccessKey: key } : { secrets: entry.secrets }, { headers: { "cache-control": "no-store" } });
			}

			if (method === "GET" && third === "plaintext" && segs.length === 3) {
				const entry = credentials.find(c => c.credentialId === second);
				if (!entry) return credentialMissing();
				const key = request.headers.get("x-one-time-access-key");
				if (key !== null) {
					if (!entry.accessGrant || entry.accessGrant.expiresAt <= Date.now() || entry.accessGrant.digest !== digestKey(key)) return credentialMissing();
					delete entry.accessGrant;
					await save();
				} else if (entry.createdBy !== me.id) return credentialMissing();
				return json({ secrets: entry.secrets }, { headers: { "cache-control": "no-store" } });
			}

			if (method === "POST" && ((second === "update" && segs.length === 3) || (second && segs.length === 2))) {
				const patch = second === "update";
				const entry = credentials.find(c => c.credentialId === (patch ? third : second) && c.createdBy === me.id);
				if (!entry) return credentialMissing();
				const req = await body();
				const incoming = req?.credential?.secrets ?? req?.secrets ?? (patch ? {} : undefined);
				if (!recordBody(incoming) || (req.secretsToRemove !== undefined && !Array.isArray(req.secretsToRemove))) return invalid();
				const secrets = patch ? { ...entry.secrets, ...incoming } : { ...incoming };
				for (const key of req.secretsToRemove ?? []) delete secrets[key];
				await putCredential("magritte-credential", entry.credentialId, secrets);
				entry.secrets = secrets;
				delete entry.accessGrant;
				if (typeof req.name === "string") entry.name = req.name;
				if (typeof req.description === "string") entry.description = req.description;
				entry.updatedAt = now();
				await save();
				return json(info(entry));
			}

			if (method === "POST" && second === "temporary" && third && segs[3] === "make-permanent" && segs.length === 4) {
				const entry = credentials.find((c) => c.credentialId === third && c.createdBy === me.id);
				if (!entry)
					return json(
						{ errorCode: "NOT_FOUND", errorName: "NamedCredential:NotFound" },
						{ status: 404 },
					);
				entry.temporary = false;
				entry.parentRid = (await body())?.parentRid ?? entry.parentRid;
				entry.updatedAt = now();
				await save();
				return json(info(entry));
			}

			if (method === "POST" && !second) {
				const req = (await body()) ?? {};
				const created = now();
				const entry: Credential = {
					credentialId: crypto.randomUUID(),
					name: req.name ?? "credential",
					description: req.description ?? "",
					parentRid: req.parentRid ?? null,
					temporary: false,
					secrets: req.credential?.secrets ?? {},
					createdBy: me.id,
					createdAt: created,
					updatedAt: created,
				};
				credentials.push(entry);
				await putCredential(
					"magritte-credential",
					entry.credentialId,
					entry.secrets,
				);
				await save();
				return json(entry.credentialId);
			}

			if (method === "PUT" && second === "batch") {
				const ids = (await body()) as string[];
				const found = (Array.isArray(ids) ? ids : []).flatMap((id) => {
					const entry = credentials.find((c) => c.credentialId === id && c.createdBy === me.id);
					return entry ? [[id, info(entry)]] : [];
				});
				return json(Object.fromEntries(found));
			}

			if (method === "GET" && third === "list")
				return json({
					values: credentials.filter((c) => c.parentRid === second && c.createdBy === me.id).map(info),
				});

			if (method === "GET" && third === "info") {
				const entry = credentials.find((c) => c.credentialId === second && c.createdBy === me.id);
				if (!entry)
					return json(
						{ errorCode: "NOT_FOUND", errorName: "NamedCredential:NotFound" },
						{ status: 404 },
					);
				return json(info(entry));
			}

			if (method === "DELETE" && second && segs.length === 2) {
				const idx = credentials.findIndex((c) => c.credentialId === second && c.createdBy === me.id);
				if (idx < 0) return credentialMissing();
				if (idx >= 0) {
					credentials.splice(idx, 1);
					await deleteCredential("magritte-credential", second);
					await save();
				}
				return json({});
			}

			return undefined;
		}

		if (head === "build") {
			if (second === "add-extract" && segs.length === 2 && method === "POST") {
				const request = await body();
				if (!request?.datasetId || !request.sourceId || !request.extractConfig)
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "Magritte:InvalidExtract" }, 400);
				const extract: ExtractRecord = {
					rid: `ri.magritte.main.extract.${crypto.randomUUID()}`,
					name: request.extractName ?? "Sync",
					sourceRid: request.sourceId,
					datasetRid: request.datasetId,
					tableName: request.extractConfig.sourceAdapter?.obj ?? "",
					createdAt: now(),
					extractConfig: request.extractConfig,
					branchName: url.searchParams.get("branchName") ?? request.branchName ?? "master",
					createdBy: currentUser().id,
				};
				if (!(await mayRunExtract(extract))) return permissionDenied();
				extracts.push(extract);
				await saveExtracts();
				return json(extract.rid);
			}
			if (!third || segs.length !== 3 || !["delete-extract", "trigger"].includes(second)) return undefined;
			const extract = extracts.find((item) => item.rid === third);
			if (!extract) return notFound("Magritte:ExtractNotFound");
			if (!(await mayRunExtract(extract))) return permissionDenied();
			if (second === "trigger" && method === "POST") {
				const branch = url.searchParams.get("branchName") ?? extract.branchName ?? "master";
				if (branch !== "master") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Magritte:UnsupportedExtractBranch" }, 400);
				if (!extract.runner) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Magritte:ExtractRunnerNotConfigured" }, 400);
				return json(await runExtract(third));
			}
			if (second === "delete-extract" && method === "DELETE") {
				if (active.has(third)) return json({ errorCode: "CONFLICT", errorName: "Magritte:ExtractRunning" }, 409);
				extracts.splice(extracts.indexOf(extract), 1);
				delete states[third];
				for (let i = runs.length - 1; i >= 0; i--) if (runs[i].extractRid === third) runs.splice(i, 1);
				await saveExtracts();
				await saveStates();
				await saveRuns();
				return json({});
			}
			return undefined;
		}

		if (head === "cdc") {
			const storedExtracts = await kvGet<ExtractRecord[]>("magritte-coordinator", "extracts");
			if (storedExtracts) extracts.splice(0, extracts.length, ...storedExtracts);
			const view = (extract: ExtractRecord) => ({
				streamingExtractId: extract.rid,
				sourceId: extract.sourceRid,
				datasetRid: extract.datasetRid,
				cdcStreamingExtractConfig: extract.cdcStreamingExtractConfig,
				createdAt: extract.createdAt,
			});
			const cdc = () => extracts.filter((extract) => extract.cdcStreamingExtractConfig);
			const readable = async (candidates: ExtractRecord[]) => {
				const allowed = await Promise.all(candidates.map(mayReadExtract));
				return candidates.filter((_, index) => allowed[index]);
			};
			if (second === "extracts" && third === "cdc" && segs[3] === "get-bulk" && method === "POST") {
				const request = await body();
				const ids: string[] = Array.isArray(request) ? request : request.streamingExtractIds ?? [];
				return json(Object.fromEntries((await readable(cdc().filter((extract) => ids.includes(extract.rid)))).map((extract) => [extract.rid, view(extract)])));
			}
			if (second === "extracts" && third === "source" && segs[3] && method === "GET")
				return json((await readable(cdc().filter((extract) => extract.sourceRid === segs[3]))).map(view));
			if (second !== "extract" || segs.length > 3) return undefined;
			const found = third ? cdc().find((extract) => extract.rid === third) : undefined;
			if (third && !found) return notFound("Magritte:CdcStreamingExtractNotFound");
			if (found && !(await (method === "GET" ? mayReadExtract : mayRunExtract)(found))) return permissionDenied();
			if (found && method === "GET") return json(view(found));
			if (found && method === "DELETE") {
				extracts.splice(extracts.indexOf(found), 1);
				await saveExtracts();
				return json({});
			}
			if (method !== "POST") return undefined;
			const request = await body();
			const config = request.cdcStreamingExtractConfig ?? found?.cdcStreamingExtractConfig;
			const sourceId = request.sourceId ?? request.sourceRid ?? found?.sourceRid;
			if (!sourceId || !config || typeof config !== "object" || Array.isArray(config))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Magritte:InvalidCdcStreamingExtract" }, 400);
			const extract: ExtractRecord = {
				rid: found?.rid ?? `ri.magritte.main.streaming-extract.${crypto.randomUUID()}`,
				name: request.streamingExtractName ?? found?.name ?? "CDC sync",
				sourceRid: sourceId,
				datasetRid: request.datasetRid ?? found?.datasetRid ?? "",
				tableName: request.tableName ?? found?.tableName ?? "",
				createdAt: found?.createdAt ?? now(),
				cdcStreamingExtractConfig: config,
			};
			if (!(await mayRunExtract(extract))) return permissionDenied();
			if (found) Object.assign(found, extract);
			else extracts.push(extract);
			await saveExtracts();
			return json(view(extract));
		}

		if (head === "extract-store" && second === "extract" && third && segs[3] === "runner") {
			if (!currentUser().isAdmin) return permissionDenied();
			const found = extracts.find((item) => item.rid === third);
			if (method === "GET")
				return found ? json(found.runner ?? null) : notFound("Magritte:ExtractNotFound");
			const req = (await body()) ?? {};
			if (!getKind(req.kind))
				return json(
					{ errorCode: "INVALID_ARGUMENT", errorName: "Magritte:UnknownConnectorKind" },
					{ status: 400 },
				);
			registerExtract({
				rid: third,
				name: req.name ?? found?.name ?? third,
				sourceRid: req.sourceRid ?? found?.sourceRid ?? "",
				datasetRid:
					req.datasetRid ??
					found?.datasetRid ??
					`ri.foundry.main.dataset.${third.split(".").pop()}`,
				tableName: found?.tableName ?? req.name ?? third,
				createdAt: found?.createdAt ?? now(),
				runner: {
					kind: req.kind,
					config: req.config ?? {},
					credentialId: req.credentialId,
					mode: req.mode === "append" ? "append" : "snapshot",
					cursorColumn: req.cursorColumn,
				},
			});
			return json(extracts.find((item) => item.rid === third));
		}

		if (head === "extract-store" && second === "extract" && third && segs[3] === "run" && method === "POST") {
			const target = extracts.find((item) => item.rid === third);
			if (!target) return notFound("Magritte:ExtractNotFound");
			if (!(await mayRunExtract(target))) return permissionDenied();
			const req = (await body()) ?? {};
			const pending = runExtract(third);
			if (req.wait) return json(await pending);
			return json(
				runs.find((item) => item.extractRid === third && item.status === "RUNNING") ??
					(await pending),
			);
		}

		if (head === "extract-store" && second === "extract" && third && segs[3] === "runs" && method === "GET")
			return json(runsOf(third).map(({ logs, ...run }) => run));

		if (head === "extract-store" && second === "extract" && third && segs[3] === "status" && method === "GET") {
			const history = runsOf(third);
			return json(history[history.length - 1] ?? null);
		}

		if (head === "extract-store" && second === "runs" && third && segs[3] === "cancel" && method === "POST") {
			const pending = runs.find((item) => item.runId === third);
			const owner = pending ? extracts.find((item) => item.rid === pending.extractRid) : undefined;
			if (owner && !(await mayRunExtract(owner))) return permissionDenied();
			const found = cancelRun(third);
			return found ? json(found) : notFound("Magritte:RunNotFound");
		}

		if (head === "extract-store" && second === "runs" && third && method === "GET") {
			const found = runs.find((item) => item.runId === third);
			return found ? json(found) : notFound("Magritte:RunNotFound");
		}

		if (head === "extract-store" && second === "extracts" && third === "bulk") {
			const req = (await body()) as string[] | { rids?: string[]; extractRids?: string[] };
			const rids = Array.isArray(req) ? req : (req.rids ?? req.extractRids ?? []);
			const readable = await readableExtracts(extracts);
			const matched = Object.fromEntries(
				rids
					.map((rid) => [rid, readable.find((item) => item.rid === rid)])
					.filter(([, item]) => item)
					.map(([rid, item]) => [rid, extractView(item as ExtractRecord)]),
			);
			return json(Array.isArray(req) ? matched : { ...matched, extracts: matched });
		}

		if (head === "extract-store" && second === "extracts" && third === "source") {
			if (method === "POST") {
				const req = (await body()) as string[];
				const sources = Array.isArray(req) ? req : [];
				return json(
					Object.fromEntries(
						sources.map((sourceId) => [
							sourceId,
							extracts
								.filter((item) => item.sourceRid === sourceId)
								.map((item) => item.rid),
						]),
					),
				);
			}
			const bySource: Record<string, string[]> = {};
			for (const item of await readableExtracts(extracts)) {
				if (!bySource[item.sourceRid]) bySource[item.sourceRid] = [];
				bySource[item.sourceRid].push(item.rid);
			}
			return json(bySource);
		}

		if (head === "extract-store" && second === "extracts" && third === "metadata") {
			const req = (await body()) as string[];
			const rids = Array.isArray(req) ? req : [];
			return json(
				Object.fromEntries(
					rids.map((rid) => {
						const found = extracts.find((item) => item.rid === rid);
						return [
							rid,
							{
								created: { time: found?.createdAt ?? now(), userId: me.id },
								lastModified: { time: found?.createdAt ?? now(), userId: me.id },
							},
						];
					}),
				),
			);
		}

		if (head === "source-store" && second === "v2" && third === "source") {
			const source = sources.find((item) => item.rid === segs[3]);
			if (!source) return sourceNotFound(segs[3] ?? "");
			if (segs[4] === "config") return ownsSource(source) ? json(source.config) : permissionDenied();
			if (segs[4] === "runtimePlatform") return json(source.runtimePlatform ?? { type: "cloud", cloud: {} });
		}

		if (head === "explore" && second === "table-based" && third) {
			const action = segs[3];
			if (third.includes("cdata") && !isCdataSourceAuthenticated(third)) {
				if (segs[4] === "v2") return json({ type: "err", err: { errorType: { type: "authenticationError", authenticationError: {} }, message: "CData OAuth authentication required" } });
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, { status: 403 });
			}
			const source = sources.find((item) => item.rid === third);
			if (!source && !third.includes("cdata")) return sourceNotFound(third);
			if (source && !ownsSource(source)) return permissionDenied();
			type Locator = { name: string; schema?: string; catalog?: string };
			type Table = { locator: Locator; rows?: Row[]; columns?: Field[]; runner?: ExtractRunner };
			const configured = Array.isArray(source?.config.tables) ? source.config.tables as Table[] : [];
			const tables: Table[] = source ? [...configured] : ["accounts", "contacts", "opportunities"].map((name) => ({ locator: { name, schema: "public" }, columns: [{ name: "id", type: "STRING", nullable: false }] }));
			for (const extract of extracts.filter((item) => item.sourceRid === third)) {
				if (tables.some((table) => table.locator.name === extract.tableName)) continue;
				tables.push({ locator: { name: extract.tableName, schema: "public" }, runner: extract.runner, columns: schemas.find((schema) => schema.datasetRid === extract.datasetRid)?.fields });
			}
			const req = (await body()) ?? {};
			const same = (a: Locator, b: Locator) => a.name === b.name && (a.schema ?? "") === (b.schema ?? "") && (a.catalog ?? "") === (b.catalog ?? "");
			const rowsOf = async (table: Table) => {
				if (table.rows) return table.rows;
				if (!table.runner) return [];
				if (source && configured.includes(table)) {
					const owner = source.createdBy === currentUser().id ? currentUser() : await getUser(source.createdBy);
					const credential = table.runner.credentialId ? credentials.find((c) => c.credentialId === table.runner?.credentialId) : undefined;
					if (!owner || (credential && credential.createdBy !== owner.id && !owner.isAdmin)) throw new AccessDeniedError({ allowed: false, resource: source.rid, operation: "secret-ref:read", reason: "role" });
					await assertSecretRefsReadable(table.runner.config, source.rid, owner);
				}
				const { kind, config } = resolveConfig(table.runner);
				return kind.pull(config);
			};
			if (
				!currentUser().isAdmin &&
				(action === "preview-table" || action === "bulkMetadata") &&
				configured.some((table) => table.runner && !table.rows)
			)
				return permissionDenied();
			if (action === "get-tables") {
				const limit = Math.max(1, Math.min(1000, Number(req.limit) || 1000));
				const selected = tables.filter((table) => !req.schema || table.locator.schema === req.schema);
				const result = { tables: selected.slice(0, limit).map((table) => ({ locator: table.locator, qualifiedName: [table.locator.catalog, table.locator.schema, table.locator.name].filter(Boolean).join("."), type: "TABLE" })), truncated: selected.length > limit };
				return json(segs[4] === "v2" ? { type: "ok", ok: result } : result);
			}
			if (action === "preview-table") {
				const table = tables.find((table) => req.locator && same(table.locator, req.locator));
				if (!table) return notFound("Magritte:TableNotFound");
				const rows = await rowsOf(table);
				const columns = table.columns ?? fieldsOf(rows);
				const maxRows = Math.max(0, Math.min(1000, Number(req.maxRows ?? 20)));
				return json({ preview: { columns, rows: rows.slice(0, maxRows).map((row) => columns.map((field) => row[field.name] ?? null)) } });
			}
			if (action === "bulkMetadata") {
				const locators: Locator[] = req.locators ?? [];
				const metadata = await Promise.all(tables.filter((table) => locators.some((locator) => same(locator, table.locator))).map(async (table) => ({ locator: table.locator, columns: table.columns ?? fieldsOf(await rowsOf(table)) })));
				return json(segs[4] === "v2" ? { type: "ok", ok: { metadata } } : { metadata });
			}
			return undefined;
		}

		if (head === "explore" && second === "custom" && third && segs[3] === "custom-request") {
			const source = sources.find((entry) => entry.rid === third);
			if (!source) return sourceNotFound(third);
			if (!ownsSource(source)) return permissionDenied();
			const req = ((await body()) ?? {}) as {
				request?: {
					type?: string;
					validateSapObjects?: { sapObjects?: string[] };
					getSapObjects?: { queryString?: string; resultSetLimit?: number };
				};
			};
			const request = req.request ?? (req as typeof req.request) ?? {};
			const reqType = request.type ?? "validateSapObjects";
			const configured = Array.isArray(source.config.sapObjects)
				? source.config.sapObjects.map(String)
				: ["KNA1", "VBAK", "VBAP", "MARA"];
			const requested = request.validateSapObjects?.sapObjects;
			const query = request.getSapObjects?.queryString?.toLowerCase() ?? "";
			const limit = Math.max(0, Number(request.getSapObjects?.resultSetLimit) || configured.length);
			const names = requested ?? configured.filter((name) => name.toLowerCase().includes(query)).slice(0, limit);
			const sapObjects = names.map((objName) => ({
				objName,
				objDesc: `${objName} table`,
				objType: "TABLE",
				objTypeDesc: "Transparent Table",
			}));
			return json({
				response: {
					type: reqType,
					validateSapObjects: { sapObjects },
					getSapObjects: { sapObjects },
					getAboutText: { erpSourceType: source.sourceType, text: source.description || source.name },
					getContexts: { contexts: Array.isArray(source.config.contexts) ? source.config.contexts : [] },
					getFeatureList: { features: Array.isArray(source.config.features) ? source.config.features : [] },
				},
			});
		}

		if (head === "streaming" && second === "extract" && segs.length <= 4) {
			if (!third && method === "POST") {
				const req = ((await body()) ?? {}) as Record<string, unknown>;
				const sourceId = String(req.sourceId ?? req.sourceRid ?? "");
				if (!mayUseStreamingSource(sourceId)) return permissionDenied();
				const rid = `ri.magritte.main.streaming-extract.${crypto.randomUUID()}`;
				streamingExtracts.push({
					rid,
					sourceId,
					config: req,
					sdk: "legacy",
					createdBy: currentUser().id,
				});
				await saveStreamingExtracts();
				return json(rid);
			}
			if (!third) return undefined;
			const extract = streamingExtracts.find((item) => item.rid === third);
			if (!extract) return notFound("StreamingTaskService:StreamingExtractNotFound");
			if (!ownsStreamingExtract(extract)) return permissionDenied();
			if (method === "DELETE" && !segs[3]) {
				streamingExtracts.splice(streamingExtracts.indexOf(extract), 1);
				await saveStreamingExtracts();
				return json({});
			}
			if (method === "GET" && segs[3] === "sdk") return json(extract.sdk);
			if (method === "GET" && !segs[3]) return json(streamingView(extract));
			if (method === "POST" && segs[3] === "migrateToNewSdk") extract.sdk = "new";
			else if (method === "POST" && segs[3] === "rollbackToLegacySdk") extract.sdk = "legacy";
			else if (method === "POST" && !segs[3]) {
				const patch = ((await body()) ?? {}) as Record<string, unknown>;
				const sourceId = String(patch.sourceId ?? patch.sourceRid ?? extract.sourceId);
				if (sourceId !== extract.sourceId && !mayUseStreamingSource(sourceId)) return permissionDenied();
				extract.config = { ...extract.config, ...patch };
				extract.sourceId = sourceId;
			} else return undefined;
			await saveStreamingExtracts();
			return json({});
		}
		if (head === "streaming" && second === "extracts" && third === "get-bulk") {
			const req = (await body()) as string[] | { rids?: string[]; extractRids?: string[] };
			const rids = Array.isArray(req) ? req : (req.rids ?? req.extractRids ?? []);
			return json(Object.fromEntries(rids.flatMap((rid) => {
				const extract = streamingExtracts.find((item) => item.rid === rid);
				return extract && ownsStreamingExtract(extract) ? [[rid, streamingView(extract)]] : [];
			})));
		}
		if (head === "streaming" && second === "extracts" && third === "get-for-sources") {
			const req = ((await body()) ?? {}) as { sourceIds?: string[]; sourceRids?: string[] };
			const ids = req.sourceIds ?? req.sourceRids ?? [];
			return json({
				streamingExtracts: Object.fromEntries(
					ids.map((sourceId) => [
						sourceId,
						streamingExtracts.filter((item) => item.sourceId === sourceId && ownsStreamingExtract(item)).map((item) => item.rid),
					]),
				),
			});
		}

		if (head === "managed-sources" && second === "sources" && method === "GET") {
			const savedSources = (await kvGet<SourceRecord[]>("magritte-coordinator", "sources")) ?? [];
			if (segs.length === 2) {
				const types = await sourceTypes();
				const registered = await types.json() as Record<string, unknown>;
				for (const source of savedSources) {
					if (!registered[source.sourceType]) registered[source.sourceType] = {
						name: source.sourceType, description: source.description, capabilities: [], syncs: {}, exports: {},
					};
				}
				return json(registered);
			}
			if (third === "metadata") {
				return json(Object.fromEntries(familyKinds().map((kind) => [kind.id, {
					name: kind.name,
					description: kind.description,
					capabilities: capabilitiesOf(kind),
					fields: kind.configFields,
					installedSources: savedSources.filter((source) => source.sourceType === kind.id).map((source) => source.rid),
				}])));
			}
			if (segs[3] === "manifest") {
				const kind = getKind(third);
				const family = familyKinds().find((entry) => entry.id === third);
				if (!kind && !family && third !== "directory") return sourceNotFound(third);
				const fields = kind?.configFields ?? family?.configFields ?? [];
				return json({ fields, sections: [{ name: "Configuration", fields: fields.map((field) => field.key) }], sourceType: third,
					installedSources: savedSources.filter((source) => source.sourceType === third).map((source) => source.rid) });
			}
			return undefined;
		}

		if (head === "source-store") {
			const response = await handleSourceStore({ method, segs, body, sources, saveSources, createSource, sourceNotFound, referencesId, owns: ownsSource });
			if (response) return response;
			if (second === "sources" && third === "types") {
				const types = await sourceTypes().json();
				for (const source of sources) types[source.sourceType] ??= { name: source.sourceType, description: "", capabilities: [], syncs: {}, exports: {} };
				return json(types);
			}
			if (second === "sources" && third === "rids")
				return json((await visibleSources(sources)).map((source) => source.rid));
			if (second === "sources" && third === "descriptions")
				return json(Object.fromEntries((await visibleSources(sources)).map((source) => [source.rid, sourceDescription(source)])));
			if (second === "v2" && third === "sources") {
				if (method === "PUT" && segs.length === 4 && !segs[3].startsWith("by-")) {
					const found = sources.find((item) => item.rid === segs[3]);
					if (!found) return sourceNotFound(segs[3]);
					if (!ownsSource(found)) return permissionDenied();
					const req = ((await body()) ?? {}) as Record<string, unknown>;
					await assertSecretRefsReadable([req.patchSourceConfigRequest, req.patchVaultEntriesRequest], found.rid);
					const patch = req.patchSourceConfigRequest as { updatedSourceConfig?: Record<string, unknown> } | undefined;
					if (patch?.updatedSourceConfig) found.config = patch.updatedSourceConfig;
					if (req.patchRuntimePlatformRequest !== undefined) {
						const patch = req.patchRuntimePlatformRequest as Record<string, unknown>;
						const variant = String(patch.type ?? "");
						const value = (patch[variant] ?? {}) as Record<string, unknown>;
						const previous = (found.runtimePlatform ?? { type: "cloud", cloud: {} }) as Record<string, unknown>;
						const kind = variant.includes("ToOnPremProxy") || variant.includes("patchOnPremProxy")
							? "onPremProxy"
							: variant.includes("ToCloud") || variant.includes("patchCloud")
								? "cloud"
								: "agent";
						found.runtimePlatform = { type: kind, [kind]: { ...(previous[kind] as object ?? {}), ...value } };
					}
					const vaultPatch = req.patchVaultEntriesRequest as { updatedVaultEntries?: Record<string, unknown>; removedVaultEntries?: string[] } | undefined;
					if (vaultPatch) {
						const entries = { ...(found.config.vaultEntries as Record<string, unknown> ?? {}), ...vaultPatch.updatedVaultEntries };
						for (const key of vaultPatch.removedVaultEntries ?? []) delete entries[key];
						found.config.vaultEntries = entries;
					}
					found.updatedAt = now();
					await saveSources();
					return json({});
				}
				const req = await body();
				const ids: string[] = Array.isArray(req) ? req : (req?.sourceIds ?? req?.sourceRids ?? req?.agentRids ?? req?.vaultEntryRids ?? req?.certificateRids ?? []);
				const requested = (get: (source: SourceRecord) => unknown, restricted = false) => json(Object.fromEntries(ids.flatMap((rid) => {
					const source = sources.find((item) => item.rid === rid);
					return source && (!restricted || ownsSource(source)) ? [[rid, get(source)]] : [];
				})));
				if (segs[3] === "runtime-platform" && segs[4] === "bulk") return requested((source) => source.runtimePlatform ?? { type: "cloud", cloud: {} });
				if (segs[3] === "config" && segs[4] === "bulk") return requested((source) => source.config, true);
				if (segs[3] === "agents" && segs[4] === "bulk") return json(Object.fromEntries(ids.map((rid) => [rid, sources.filter((source) => source.agentRids.includes(rid)).map((source) => source.rid)])));
				if (segs[3] === "oauth2-metadata" && segs[4] === "bulk") return requested((source) => source.config.oauth2Metadata ?? null, true);
				if (segs[3] === "vault-entries" && segs[4] === "bulk") return requested((source) => source.config.vaultEntries ?? {}, true);
				if (segs[3]?.startsWith("by-")) {
					const key = segs[3] === "by-client-certificates" ? "clientCertificates" : segs[3] === "by-server-certificate-bundles" ? "serverCertificateBundles" : "vaultEntries";
					return json(Object.fromEntries(ids.map((rid) => [rid, sources.filter((source) => referencesId(source.config[key], rid)).map((source) => source.rid)])));
				}
			}
			return undefined;
		}

		if (head === "extract-store") {
			if (second === "extracts") {
				if (third === "source") return emptyMap();
				if (third === "bulk") return emptyMap();
				if (third === "metadata") return emptyMap();
				if (third === "count") return emptyMap();
				if (third === "page") return json({ values: [], nextPageToken: null });
				if (!third) return json([]);
			}
			return undefined;
		}

		if (head === "external-stack-sharing") {
			const response = await handleExternalStackSharing({ method, body }, segs.map(decodeURIComponent));
			if (response) return response;
		}

		if (head === "external-stack") {
			const response = await handleExternalStacks({ method, body, url }, segs.map(decodeURIComponent), createSource);
			if (response) return response;
		}

		if (head === "sources") {
			const query = url.searchParams;
			if (!second && method === "POST") {
				const created = await createSource(((await body()) ?? {}) as Record<string, unknown>);
				return json(sourceView(created));
			}
			if (!second) return page(sources.map(sourceView), query);
			if (second === "search") {
				const req = method === "POST" ? (((await body()) ?? {}) as Record<string, unknown>) : {};
				const term = String(req.query ?? req.searchText ?? query.get("query") ?? query.get("q") ?? "").toLowerCase();
				const type = (req.sourceType ?? query.get("sourceType")) as string | null;
				return page(
					sources
						.filter((source) => !term || source.name.toLowerCase().includes(term) || source.rid.includes(term))
						.filter((source) => !type || source.sourceType === type)
						.map(sourceView),
					query,
				);
			}
			if (second === "stale-sources") {
				const cutoff = Date.now() - (Number(query.get("staleAfterMs")) || staleAfterMs);
				return page(
					sources
						.filter((source) => {
							const last = lastSuccessOf(source.rid);
							return !last || Date.parse(last) < cutoff;
						})
						.map(sourceView),
					query,
				);
			}
			const found = sources.find((source) => source.rid === second);
			if (third === "status") {
				if (!found && !second.includes("cdata")) return sourceNotFound(second);
				const health = found
					? sourceStatus(found)
					: isCdataSourceAuthenticated(second)
						? { status: "HEALTHY", errors: [] as string[] }
						: { status: "UNHEALTHY", errors: ["CData OAuth authentication required"] };
				return json({
					sourceRid: second,
					status: health.status,
					state: health.status,
					healthy: health.status === "HEALTHY",
					lastCheckedAt: now(),
					lastSuccessfulSync: lastSuccessOf(second),
					errors: health.errors,
					warnings: [],
				});
			}
			if (!found) return sourceNotFound(second);
			if (third === "syncs")
				return page(extracts.filter((item) => item.sourceRid === second).map(syncView), query);
			if (third === "agents") {
				if ((method === "PUT" || method === "POST") && !ownsSource(found)) return permissionDenied();
				if (method === "PUT" || method === "POST") {
					const req = (await body()) as string[] | { agentRids?: string[] };
					found.agentRids = Array.isArray(req) ? req : (req?.agentRids ?? []);
					found.updatedAt = now();
					await saveSources();
				}
				return page(
					agents.filter((agent) => found.agentRids.includes(agent.rid)).map(agentView),
					query,
				);
			}
			if (segs.length !== 2) return undefined;
			if (method !== "GET" && !ownsSource(found)) return permissionDenied();
			if (method === "DELETE") {
				sources.splice(sources.indexOf(found), 1);
				await saveSources();
				return json({});
			}
			if (method === "PUT" || method === "PATCH") {
				const req = ((await body()) ?? {}) as Partial<SourceRecord>;
				if (typeof req.name === "string") found.name = req.name;
				if (typeof req.description === "string") found.description = req.description;
				found.updatedAt = now();
				await saveSources();
			}
			return json(sourceView(found));
		}

		if (head === "syncs") {
			if (!second) {
				const sourceRid = url.searchParams.get("sourceRid");
				return page(
					extracts.filter((item) => !sourceRid || item.sourceRid === sourceRid).map(syncView),
					url.searchParams,
				);
			}
			const found = extracts.find((item) => item.rid === second);
			if (!found) return notFound("Magritte:SyncNotFound");
			if (third === "runs")
				return page(runsOf(second).map((run) => ({ ...run, logs: undefined })), url.searchParams);
			return json(syncView(found));
		}

		if (head === "preview" && second === "source-adapter" && method === "POST") {
			const req = await body();
			const source = sources.find((s) => s.rid === req?.sourceRid && s.createdBy === me.id);
			if (!source) return sourceNotFound(req?.sourceRid ?? "");
			const config = recordBody(source.config.config) ? source.config.config : source.config;
			const table = req.sourceAdapter?.config?.table;
			const rows = typeof table === "string" && recordBody(config.tables) && Object.hasOwn(config.tables, table)
				? config.tables[table]
				: table === undefined ? config.rows ?? config.inlineRows : undefined;
			if (!Array.isArray(rows)) return json({ type: "failure", failure: { message: "No local rows configured for the selected source or table" } });
			const sample = (await getKind("inline-rows")?.pull({ rows: rows.slice(0, 100) })) ?? [];
			const fields = fieldsOf(sample);
			return json({ type: "tableResponseV2", tableResponseV2: {
				columnSchema: fields.map((field) => ({ columnIdentifier: field.name, foundryFieldSchema: field })),
				rows: sample.map((row) => ({ cells: fields.map((field) => ({ value: row[field.name] == null ? null : String(row[field.name]) })) })),
			} });
		}

		if (head === "streaming" && second === "extracts") return emptyMap();

		if (head === "agents") {
			if (!second && method === "POST") {
				const input: unknown = await body();
				if (Array.isArray(input))
					return json(
						Object.fromEntries(
							agents
								.filter((item) => !item.disabled && input.includes(item.rid))
								.map((item) => [item.rid, agentView(item)]),
						),
					);
				const req = (input ?? {}) as Record<string, unknown>;
				const agent: AgentRecord = {
					rid: `ri.magritte.main.agent.${crypto.randomUUID()}`,
					name: String(req.name ?? req.displayName ?? "agent"),
					host: String(req.host ?? req.hostname ?? "localhost"),
					createdAt: now(),
					createdBy: currentUser().id,
					lastHeartbeat: null,
					banned: req.banned === true,
				};
				agents.push(agent);
				await saveAgents();
				return json(agentView(agent));
			}
			if (!second) return json(agents.filter((item) => !item.disabled).map(agentView));
			const agent = agents.find((item) => item.rid === second);
			if (!agent)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Magritte:AgentNotFound",
						parameters: { agentRid: second },
					},
					{ status: 404 },
				);
			if (third === "heartbeat" && method === "POST") {
				agent.lastHeartbeat = now();
				await saveAgents();
				return json(agentView(agent));
			}
			if (third === "sources")
				return page(
					sources.filter((source) => source.agentRids.includes(agent.rid)).map(sourceView),
					url.searchParams,
				);
			if (segs.length !== 2) return undefined;
			if (method === "DELETE") {
				agents.splice(agents.indexOf(agent), 1);
				for (const source of sources)
					source.agentRids = source.agentRids.filter((rid) => rid !== agent.rid);
				await saveAgents();
				await saveSources();
				return json({});
			}
			return json(agentView(agent));
		}

		if (head === "bootvisor") {
			if (second === "host" && third === "bulk") return emptyMap();
			if (second === "host" && third) return json(null);
			if (segs.length !== 3 || (third !== "config" && third !== "configuration"))
				return undefined;
			const agent = agents.find((item) => item.rid === second);
			if (!agent)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Magritte:AgentNotFound",
						parameters: { agentRid: second },
					},
					{ status: 404 },
				);
			if (method === "GET") return json(agent.bootvisorConfiguration ?? {});
			if (method === "POST") {
				const configuration: unknown = await body();
				if (!configuration || typeof configuration !== "object" || Array.isArray(configuration))
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "Magritte:InvalidBootvisorConfiguration" }, 400);
				agent.bootvisorConfiguration = configuration as Record<string, unknown>;
				await saveAgents();
				return json(agent.bootvisorConfiguration);
			}
		}

		if (head === "status" || head === "health" || head === "ping")
			return json({ status: "HEALTHY", checkedAt: now(), query: url.search });

		return undefined;
	},
};

export default svc;

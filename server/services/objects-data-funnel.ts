import { kvGet, kvSet } from "../db";
import { authorize, READ, WRITE } from "../lib/access";
import { countRecords, csvRecords } from "../lib/dataset-records";
import { isVirtual } from "../lib/dataset-rows";
import { derivedFields } from "../lib/geo";
import { persistentMap } from "../lib/persistent-state";
import {
	type Field,
	filesOf,
	type ObjectTypeDef,
	objectTypeDefs,
	onTransactionCommit,
	resources,
	schemaOf,
	txnsOf,
} from "../lib/store";
import { latestStream } from "../lib/streams";
import { type Ctx, json, type Service } from "../router";
import { buildHooks } from "./pipeline-executor";

type Locator = { rid: string; ref?: unknown };
type Snapshot = { objectTypes: Locator[] };

type IndexState = "NOT_STARTED" | "INDEXING" | "ACTIVE" | "FAILED";
type ErrorKind =
	| "NULL_PRIMARY_KEY"
	| "DUPLICATE_PRIMARY_KEY"
	| "TYPE_COERCION_FAILURE";
type RowError = {
	kind: ErrorKind;
	message: string;
	transaction: string;
	path: string;
	row: number;
	primaryKey?: string;
};
type Trigger = "commit" | "build" | "reindex" | "replay";
type Run = {
	mode: "full" | "incremental";
	trigger: Trigger;
	rowsRead: number;
	added: number;
	updated: number;
	deleted: number;
	unchanged: number;
	failed: number;
	at: string;
};
type TypeStatus = {
	objectType: string;
	objectTypeId: string;
	datasetRid: string;
	state: IndexState;
	rowsRead: number;
	objectsIndexed: number;
	lastIndexedTransaction: string | null;
	lastIndexedAt: string | null;
	lastRun: Run | null;
	errorCounts: Partial<Record<ErrorKind, number>>;
	errorSample: RowError[];
	failure: string | null;
};
type Source = {
	transaction: string;
	type: string;
	path: string;
	rows: Record<string, string>[];
};

const prefix = "/objects-data-funnel/api";
const typePrefix = "ri.ontology.main.object-type.";
const errorSampleLimit = 20;

const { map: snapshots, save } = await persistentMap<string, Snapshot>(
	"objects-data-funnel",
	"snapshots",
);
const { map: statuses, save: saveStatuses } = await persistentMap<
	string,
	TypeStatus
>("objects-data-funnel", "index-statuses");
const hashes = new Map<string, Map<string, string>>();
const queues = new Map<string, Promise<unknown>>();

const datasetDef = (id: string): ObjectTypeDef | undefined => {
	const dataset = resources.find(
		(resource) => resource.type === "dataset" && resource.name === id,
	);
	const fields = dataset ? (schemaOf(dataset.rid)?.fields ?? []) : [];
	if (!dataset || !fields.length) return undefined;
	return {
		id,
		rid: `${typePrefix}${id}`,
		datasetRid: dataset.rid,
		primaryKey: fields[0].name,
		titleProperty: null,
		displayName: id,
		pluralDisplayName: id,
		properties: fields,
	};
};

const defOf = (rid: string) =>
	objectTypeDefs.find((def) => def.rid === rid) ??
	(rid.startsWith(typePrefix) ? datasetDef(rid.slice(typePrefix.length)) : undefined);

const typeDefs = () => {
	const extra = [...statuses.keys()].flatMap((rid) =>
		objectTypeDefs.some((def) => def.rid === rid) ? [] : (defOf(rid) ?? []),
	);
	return [...objectTypeDefs, ...extra];
};

const maintenanceTypeDefs = () => {
	const existing = typeDefs();
	const seen = new Set(existing.map((def) => def.rid));
	const fromDatasets = resources.flatMap((resource) => {
		if (resource.type !== "dataset") return [];
		const rid = `${typePrefix}${resource.name}`;
		if (seen.has(rid)) return [];
		const def = datasetDef(resource.name);
		if (!def) return [];
		seen.add(rid);
		return [def];
	});
	return [...existing, ...fromDatasets];
};

const blankStatus = (def: ObjectTypeDef): TypeStatus => ({
	objectType: def.rid,
	objectTypeId: def.id,
	datasetRid: def.datasetRid,
	state: "NOT_STARTED",
	rowsRead: 0,
	objectsIndexed: 0,
	lastIndexedTransaction: null,
	lastIndexedAt: null,
	lastRun: null,
	errorCounts: {},
	errorSample: [],
	failure: null,
});

const statusOf = (def: ObjectTypeDef) =>
	statuses.get(def.rid) ?? blankStatus(def);

const hashesOf = async (def: ObjectTypeDef) => {
	const cached = hashes.get(def.rid);
	if (cached) return cached;
	const stored = await kvGet<Record<string, string>>(
		"objects-data-funnel",
		`hashes:${def.rid}`,
	);
	const loaded = new Map(Object.entries(stored ?? {}));
	hashes.set(def.rid, loaded);
	return loaded;
};

const isInteger = (value: string) => /^[+-]?\d+$/.test(value);
const isNumber = (value: string) => value.trim() !== "" && Number.isFinite(Number(value));

const coercers: Record<string, (value: string) => boolean> = {
	INTEGER: isInteger,
	LONG: isInteger,
	SHORT: isInteger,
	BYTE: isInteger,
	FLOAT: isNumber,
	DOUBLE: isNumber,
	DECIMAL: isNumber,
	BOOLEAN: (value) => /^(true|false)$/i.test(value),
	DATE: (value) =>
		/^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)),
	TIMESTAMP: (value) => !Number.isNaN(Date.parse(value)),
};

const coercionProblem = (row: Record<string, string>, fields: Field[]) => {
	for (const field of fields) {
		const value = row[field.name];
		if (value === undefined) continue;
		if (value === "") {
			if (!field.nullable)
				return `property ${field.name} is not nullable but the value is empty`;
			continue;
		}
		if (coercers[field.type.toUpperCase()]?.(value) === false)
			return `cannot coerce ${JSON.stringify(value)} to ${field.type} for property ${field.name}`;
	}
	return undefined;
};

const rowHash = (row: Record<string, string>) =>
	Bun.hash(JSON.stringify(Object.entries(row))).toString(36);

const chainOf = (datasetRid: string) => {
	const committed = txnsOf(datasetRid).filter(
		(txn) => txn.branchId === "master" && txn.status === "COMMITTED",
	);
	const lastSnapshot = committed.findLastIndex(
		(txn) => txn.type === "SNAPSHOT",
	);
	return committed.slice(Math.max(lastSnapshot, 0));
};

const sourcesOf = (
	datasetRid: string,
	chain: ReturnType<typeof chainOf>,
	onlyEffective: boolean,
) => {
	const files = filesOf(datasetRid).filter((file) =>
		file.path.endsWith(".csv"),
	);
	const effective = new Map<string, Source>();
	for (const txn of chain) {
		for (const file of files.filter((item) => item.transactionRid === txn.rid)) {
			if (txn.type === "DELETE") {
				effective.delete(file.path);
				continue;
			}
			effective.set(`${onlyEffective ? "" : `${txn.rid}|`}${file.path}`, {
				transaction: txn.rid,
				type: txn.type,
				path: file.path,
				rows: csvRecords(file.content),
			});
		}
	}
	return [...effective.values()];
};

const record = (status: TypeStatus, error: RowError) => {
	status.errorCounts[error.kind] = (status.errorCounts[error.kind] ?? 0) + 1;
	if (status.errorSample.length < errorSampleLimit)
		status.errorSample.push(error);
};

const runIndex = async (
	def: ObjectTypeDef,
	trigger: Trigger,
	force: boolean,
) => {
	const previous = statusOf(def);
	const chain = chainOf(def.datasetRid);
	const virtual = isVirtual(def.datasetRid);
	const lastRef = chain.at(-1)?.rid ?? (virtual ? "virtual" : null);
	if (
		!force &&
		!virtual &&
		previous.state === "ACTIVE" &&
		previous.lastIndexedTransaction === lastRef
	)
		return previous;
	const status: TypeStatus = { ...previous, state: "INDEXING", failure: null };
	statuses.set(def.rid, status);
	const failWith = (message: string) => {
		status.state = "FAILED";
		status.failure = message;
		saveStatuses();
		return status;
	};
	const fields = schemaOf(def.datasetRid)?.fields ?? def.properties;
	if (!fields.some((field) => field.name === def.primaryKey))
		return failWith(
			`primary key ${def.primaryKey} is not a column of ${def.datasetRid}`,
		);
	if (!lastRef)
		return failWith(`dataset ${def.datasetRid} has no committed transaction`);
	const properties = def.properties.length ? def.properties : fields;
	const index = await hashesOf(def);
	const previousIndex = chain.findIndex(
		(txn) => txn.rid === previous.lastIndexedTransaction,
	);
	const incremental =
		!force &&
		!virtual &&
		previous.state === "ACTIVE" &&
		previousIndex >= 0 &&
		chain.slice(previousIndex + 1).every((txn) => txn.type !== "DELETE");
	const run: Run = {
		mode: incremental ? "incremental" : "full",
		trigger,
		rowsRead: 0,
		added: 0,
		updated: 0,
		deleted: 0,
		unchanged: 0,
		failed: 0,
		at: new Date().toISOString(),
	};
	if (virtual) {
		const count = await countRecords(def.datasetRid);
		run.rowsRead = count;
		run.unchanged = count;
		hashes.set(def.rid, new Map());
		status.state = "ACTIVE";
		status.rowsRead = count;
		status.objectsIndexed = count;
		status.lastIndexedTransaction = lastRef;
		status.lastIndexedAt = run.at;
		status.lastRun = run;
		saveStatuses();
		return status;
	}
	let sources: Source[];
	try {
		sources = sourcesOf(
					def.datasetRid,
					incremental ? chain.slice(previousIndex + 1) : chain,
					!incremental,
				);
	} catch (error) {
		return failWith(error instanceof Error ? error.message : String(error));
	}
	const next = incremental ? new Map(index) : new Map<string, string>();
	const seen = new Set<string>();
	if (!incremental) {
		status.errorCounts = {};
		status.errorSample = [];
	}
	for (const source of sources) {
		let rowNumber = 0;
		for (const row of source.rows) {
			rowNumber++;
			run.rowsRead++;
			const key = row[def.primaryKey];
			const fail = (kind: ErrorKind, message: string) => {
				run.failed++;
				record(status, {
					kind,
					message,
					transaction: source.transaction,
					path: source.path,
					row: rowNumber,
					primaryKey: key || undefined,
				});
			};
			if (key === undefined || key === "") {
				fail("NULL_PRIMARY_KEY", `primary key ${def.primaryKey} is null`);
				continue;
			}
			const problem = coercionProblem(row, properties);
			if (problem) {
				fail("TYPE_COERCION_FAILURE", problem);
				continue;
			}
			if (
				seen.has(key) ||
				(incremental && source.type === "APPEND" && index.has(key))
			) {
				fail("DUPLICATE_PRIMARY_KEY", `primary key ${key} is already indexed`);
				continue;
			}
			seen.add(key);
			const hash = rowHash(row);
			const before = index.get(key);
			if (before === undefined) run.added++;
			else if (before === hash) run.unchanged++;
			else run.updated++;
			next.set(key, hash);
		}
	}
	if (!incremental)
		for (const key of index.keys()) if (!next.has(key)) run.deleted++;
	hashes.set(def.rid, next);
	status.state = "ACTIVE";
	status.rowsRead = run.rowsRead;
	status.objectsIndexed = next.size;
	status.lastIndexedTransaction = lastRef;
	status.lastIndexedAt = run.at;
	status.lastRun = run;
	await kvSet(
		"objects-data-funnel",
		`hashes:${def.rid}`,
		Object.fromEntries(next),
	).catch((error) =>
		console.error("[objects-data-funnel] hash write failed", error),
	);
	saveStatuses();
	return status;
};

const indexType = (def: ObjectTypeDef, trigger: Trigger, force = false) => {
	const queued = (queues.get(def.rid) ?? Promise.resolve())
		.catch(() => undefined)
		.then(() => runIndex(def, trigger, force));
	queues.set(def.rid, queued);
	return queued;
};

const replayType = async (def: ObjectTypeDef) => {
	await (queues.get(def.rid) ?? Promise.resolve()).catch(() => undefined);
	hashes.set(def.rid, new Map());
	statuses.set(def.rid, blankStatus(def));
	return indexType(def, "replay", true);
};

const indexDataset = (datasetRid: string, trigger: Trigger) => {
	for (const def of typeDefs()) {
		if (def.datasetRid !== datasetRid) continue;
		indexType(def, trigger).catch((error) =>
			console.error(`[objects-data-funnel] indexing ${def.rid} failed`, error),
		);
	}
};

onTransactionCommit((datasetRid) => indexDataset(datasetRid, "commit"));
buildHooks.push(async (datasetRid, branch) => {
	if (branch === "master") indexDataset(datasetRid, "build");
});

export const settleIndexing = () =>
	Promise.all([...queues.values()].map((queue) => queue.catch(() => undefined)));

const filterDefs = async (defs: ObjectTypeDef[], operation: string) => {
	const allowed = await Promise.all(
		defs.map(async (def) => (await authorize(def.datasetRid, operation)).allowed),
	);
	return defs.filter((_, index) => allowed[index]);
};
const readableDefs = (defs: ObjectTypeDef[]) => filterDefs(defs, READ);
const writableDefs = (defs: ObjectTypeDef[]) => filterDefs(defs, WRITE);

const directSourcePrefix = "ri.ontology.main.direct-source.";

const directSourceSchema = async (rid: string) => {
	if (!rid.startsWith(directSourcePrefix)) return undefined;
	const id = rid.slice(directSourcePrefix.length);
	await kvGet("direct-write", "sources");
	const def = objectTypeDefs.find((item) => item.id === id);
	const dataset = resources.find(
		(resource) => resource.type === "dataset" && resource.name === id,
	);
	const datasetRid = def?.datasetRid ?? dataset?.rid;
	if (!datasetRid) return undefined;
	if (!(await authorize(datasetRid, READ)).allowed) return undefined;
	const fields = schemaOf(datasetRid)?.fields ?? [];
	const key = fields.find((field) => field.name === def?.primaryKey) ?? fields[0];
	return {
		fieldSchemaList: [...(key ? [key] : []), ...derivedFields(id)].map(
			(field) => ({
				name: field.name,
				type: field.type,
				nullable: field.nullable,
				customMetadata: {},
			}),
		),
		customMetadata: {},
	};
};

export default {
	name: "objects-data-funnel",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const directSchema = path.match(
			/^\/direct\/write\/([^/]+)\/(declared-schema|schema)$/,
		);
		if (directSchema && ctx.method === "GET") {
			const schema = await directSourceSchema(decodeURIComponent(directSchema[1]));
			if (schema) return json(schema);
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "DirectWriteService:DirectSourceNotFound",
				},
				{ status: 404 },
			);
		}
		const snapshotRequest = path === "/view/snapshot" && ctx.method === "PUT";
		const readRequest =
			ctx.method === "POST" &&
			[
				"/view/currentV4",
				"/view/currentStreamV3",
				"/view/policiesV3",
				"/status/object-type",
				"/indexing/reindex",
				"/indexing/replay",
			].includes(path);
		if (!snapshotRequest && !readRequest) return undefined;

		const body = await ctx.body();
		if (
			body?.objectTypes != null &&
			(!Array.isArray(body.objectTypes) ||
				body.objectTypes.some(
					(locator: Locator) => typeof locator?.rid !== "string",
				))
		)
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "ViewService:InvalidObjectTypes",
				},
				{ status: 400 },
			);

		const snapshot =
			body?.snapshotId == null ? undefined : snapshots.get(body.snapshotId);
		if (readRequest && body?.snapshotId != null && !snapshot)
			return json(
				{ errorCode: "NOT_FOUND", errorName: "ViewService:SnapshotNotFound" },
				{ status: 404 },
			);

		const objectTypes: Locator[] =
			body?.objectTypes ?? snapshot?.objectTypes ?? [];
		const knownTypes = new Set([
			...resources
				.filter((resource) => resource.type === "dataset")
				.map((resource) => `${typePrefix}${resource.name}`),
			...objectTypeDefs.map((def) => def.rid),
		]);
		if (objectTypes.some((locator) => !knownTypes.has(locator.rid)))
			return json(
				{ errorCode: "NOT_FOUND", errorName: "ViewService:ObjectTypeNotFound" },
				{ status: 404 },
			);

		if (snapshotRequest) {
			const snapshotId = crypto.randomUUID();
			snapshots.set(snapshotId, { objectTypes });
			save();
			return json({ snapshotId });
		}
		if (path === "/status/object-type") {
			const wanted =
				typeof body?.objectType === "string"
					? [{ rid: body.objectType }]
					: objectTypes;
			const defs = wanted.length
				? wanted.flatMap((locator) => defOf(locator.rid) ?? [])
				: typeDefs();
			const readable = await readableDefs(defs);
			return json({ statuses: readable.map(statusOf) });
		}
		if (path === "/indexing/reindex" || path === "/indexing/replay") {
			const requested = objectTypes.length
				? objectTypes.flatMap((locator) => defOf(locator.rid) ?? [])
				: typeDefs();
			const defs = await writableDefs(requested);
			const results = await Promise.all(
				defs.map((def) =>
					path === "/indexing/replay"
						? replayType(def)
						: indexType(def, "reindex", true),
				),
			);
			return json({ statuses: results });
		}
		if (path === "/view/policiesV3") return json({ policies: [] });
		if (path === "/view/currentStreamV3") {
			return json({
				views: objectTypes.map((locator) => {
					const ref = locator.ref as { type?: string; branch?: string } | undefined;
					const branch = ref?.type === "branch" ? ref.branch : "master";
					const def = defOf(locator.rid);
					const stream = def && branch ? latestStream(def.datasetRid, branch) : undefined;
					return {
						locator,
						resolved: {
							ref: locator.ref ?? null,
							views: stream?.isActive ? [{ viewRid: stream.viewRid, datasetRid: stream.datasetRid, branch: stream.branch }] : [],
						},
					};
				}),
			});
		}
		return json({
			views: objectTypes.map((locator) => ({
				locator,
				resolved: { ref: locator.ref ?? null, views: [] },
			})),
		});
	},
} satisfies Service;

export const funnelMaintenance = {
	defOf,
	statusOf,
	typeDefs: maintenanceTypeDefs,
	replay: replayType,
	reindex: (def: ObjectTypeDef) => indexType(def, "reindex", true),
	hashCount: async (def: ObjectTypeDef) => (await hashesOf(def)).size,
	cancelSnapshot: async (id: string) => {
		const canceled = snapshots.delete(id);
		await save();
		return canceled;
	},
};

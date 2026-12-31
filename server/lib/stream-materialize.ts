import { AccessDeniedError, assertAccess, READ, WRITE } from "./access";
import { stringifyCsv } from "./csv";
import { currentUser } from "./current-user";
import { emitObjectEdit } from "./object-changes";
import { persistentMap } from "./persistent-state";
import {
	files,
	notifyTransactionCommit,
	scheduleFlush,
	schemaOf,
	transactions,
} from "./store";
import {
	endOffsets,
	partitionIds,
	readRecords,
	startOffsets,
	streamByView,
	subscribe,
} from "./streams";

type Row = Record<string, string>;

export type MaterializeSpec = {
	id: string;
	source: string;
	datasetRid: string;
	branch?: string;
	mode: "append" | "upsert";
	keyField?: string;
	deleteField?: string;
	objectTypeId?: string;
	batchRecords?: number;
	flushMs?: number;
	createdBy?: string;
};

type State = {
	offsets: Record<string, number>;
	columns: string[];
	rows: Record<string, Row>;
	recordsIn: number;
	rowsWritten: number;
	transactions: number;
	objectEdits: number;
	lastTransactionRid: string | null;
	lastFlushAt: string | null;
};

type Runtime = {
	spec: MaterializeSpec;
	state: State;
	pending: Row[];
	changed: Map<string, Row | null>;
	before: Map<string, Row | null>;
	timer: ReturnType<typeof setTimeout> | undefined;
	unsubscribe: () => void;
	idle: Promise<unknown>;
};

const NAMESPACE = "stream-materializations";
const reservedIds = new Set(["specs", "running"]);
const specs = new Map<string, MaterializeSpec>();
const runtimes = new Map<string, Runtime>();
let loaded: Promise<void> | undefined;

const emptyState = (): State => ({
	offsets: {},
	columns: [],
	rows: {},
	recordsIn: 0,
	rowsWritten: 0,
	transactions: 0,
	objectEdits: 0,
	lastTransactionRid: null,
	lastFlushAt: null,
});

const load = () => {
	loaded ??= persistentMap<string, MaterializeSpec>(NAMESPACE, "specs").then(
		({ map }) => {
			for (const [id, spec] of map) specs.set(id, spec);
		},
	);
	return loaded;
};

const saveSpecs = async () => {
	const { map, save } = await persistentMap<string, MaterializeSpec>(
		NAMESPACE,
		"specs",
	);
	map.clear();
	for (const [id, spec] of specs) map.set(id, spec);
	await save();
};

const saveRunning = async () => {
	const { map, save } = await persistentMap<string, boolean>(
		NAMESPACE,
		"running",
	);
	map.clear();
	for (const id of runtimes.keys()) map.set(id, true);
	await save();
};

const saveState = async (id: string, state: State) => {
	const { map, save } = await persistentMap<string, State>(NAMESPACE, id);
	map.set("state", state);
	await save();
};

const textOf = (value: unknown) => {
	if (value === null || value === undefined) return "";
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
};

export const validateMaterialization = (input: unknown): MaterializeSpec => {
	const spec = input as Partial<MaterializeSpec>;
	if (!spec || typeof spec !== "object") throw new Error("spec must be an object");
	if (!spec.id || typeof spec.id !== "string") throw new Error("id is required");
	if (reservedIds.has(spec.id)) throw new Error("id is reserved");
	if (!spec.source || !streamByView(spec.source))
		throw new Error("source stream not found");
	if (!spec.datasetRid || typeof spec.datasetRid !== "string")
		throw new Error("datasetRid is required");
	if (spec.mode !== "append" && spec.mode !== "upsert")
		throw new Error("mode must be append or upsert");
	if (spec.mode === "upsert" && !spec.keyField)
		throw new Error("upsert needs keyField");
	if (spec.objectTypeId && spec.mode !== "upsert")
		throw new Error("objectTypeId needs upsert mode");
	for (const name of ["batchRecords", "flushMs"] as const) {
		const value = spec[name];
		if (value !== undefined && (!Number.isFinite(value) || value <= 0))
			throw new Error(`${name} must be positive`);
	}
	return { ...spec, createdBy: undefined } as MaterializeSpec;
};

const mayManage = (spec: MaterializeSpec) => {
	const user = currentUser();
	return user.isAdmin || spec.createdBy === user.id;
};

const assertManage = (spec: MaterializeSpec) => {
	if (!mayManage(spec))
		throw new AccessDeniedError({
			allowed: false,
			resource: spec.id,
			operation: WRITE,
			reason: "role",
		});
};

const assertSpecAccess = async (spec: MaterializeSpec) => {
	const source = streamByView(spec.source);
	if (source) await assertAccess(source.datasetRid, READ);
	await assertAccess(spec.datasetRid, WRITE);
	if (spec.objectTypeId)
		await assertAccess(`ri.ontology.main.object-type.${spec.objectTypeId}`, WRITE);
};

const columnsFor = (rt: Runtime, row: Row) => {
	const { columns } = rt.state;
	if (!columns.length) {
		const fields = schemaOf(rt.spec.datasetRid, rt.spec.branch)?.fields;
		if (fields?.length) columns.push(...fields.map((field) => field.name));
	}
	for (const name of Object.keys(row))
		if (name !== rt.spec.deleteField && !columns.includes(name))
			columns.push(name);
};

const ingest = (rt: Runtime, value: Record<string, unknown>) => {
	const row: Row = Object.fromEntries(
		Object.entries(value).map(([name, cell]) => [name, textOf(cell)]),
	);
	rt.state.recordsIn += 1;
	columnsFor(rt, row);
	if (rt.spec.mode === "append") {
		rt.pending.push(row);
		return;
	}
	const key = row[rt.spec.keyField as string];
	if (key === undefined || key === "") return;
	if (!rt.before.has(key)) rt.before.set(key, rt.state.rows[key] ?? null);
	const deleted =
		rt.spec.deleteField !== undefined &&
		["true", "1"].includes(row[rt.spec.deleteField] ?? "");
	if (deleted) {
		delete rt.state.rows[key];
		rt.changed.set(key, null);
		return;
	}
	const merged = { ...rt.state.rows[key], ...row };
	if (rt.spec.deleteField) delete merged[rt.spec.deleteField];
	rt.state.rows[key] = merged;
	rt.changed.set(key, merged);
};

const pathPrefix = (spec: MaterializeSpec) => `materialized/${spec.id}/`;

const commit = (rt: Runtime) => {
	const { spec, state } = rt;
	const upsert = spec.mode === "upsert";
	if (upsert ? !rt.changed.size : !rt.pending.length) return;
	const body = upsert ? Object.values(state.rows) : rt.pending;
	const content = stringifyCsv([
		state.columns,
		...body.map((row) => state.columns.map((name) => row[name] ?? "")),
	]);
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	const at = new Date().toISOString();
	const prefix = pathPrefix(spec);
	if (upsert)
		for (let i = files.length - 1; i >= 0; i--)
			if (
				files[i].datasetRid === spec.datasetRid &&
				files[i].path.startsWith(prefix)
			)
				files.splice(i, 1);
	transactions.push({
		rid: transactionRid,
		datasetRid: spec.datasetRid,
		branchId: spec.branch ?? "master",
		type: upsert ? "SNAPSHOT" : "APPEND",
		status: "COMMITTED",
		startedAt: at,
		closedAt: at,
	});
	files.push({
		datasetRid: spec.datasetRid,
		transactionRid,
		path: `${prefix}${String(state.transactions).padStart(8, "0")}.csv`,
		sizeBytes: Buffer.byteLength(content),
		content,
	});
	state.rowsWritten += upsert ? rt.changed.size : rt.pending.length;
	state.transactions += 1;
	state.lastTransactionRid = transactionRid;
	state.lastFlushAt = at;
	if (upsert && spec.objectTypeId) emitEdits(rt);
	rt.pending = [];
	rt.changed.clear();
	rt.before.clear();
	scheduleFlush();
	notifyTransactionCommit(spec.datasetRid);
	const snapshot = structuredClone(state);
	rt.idle = rt.idle.then(() => saveState(spec.id, snapshot));
};

const emitEdits = (rt: Runtime) => {
	const typeId = rt.spec.objectTypeId as string;
	const field = rt.spec.keyField as string;
	for (const [key, after] of rt.changed) {
		const before = rt.before.get(key) ?? null;
		if (!before && !after) continue;
		rt.state.objectEdits += 1;
		void emitObjectEdit({
			kind: !after ? "delete" : before ? "modify" : "create",
			typeId,
			typeRid: `ri.ontology.main.object-type.${typeId}`,
			primaryKey: key,
			primaryKeyField: field,
			objectRid: `ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(key)}`,
			before,
			after,
			origin: [`stream-materialization:${rt.spec.id}`],
		});
	}
};

const pump = (rt: Runtime) => {
	let read = 0;
	for (const partition of partitionIds(rt.spec.source)) {
		let from = Math.max(
			rt.state.offsets[partition] ?? 0,
			startOffsets(rt.spec.source)?.[partition] ?? 0,
		);
		for (;;) {
			const batch = readRecords(rt.spec.source, partition, from, 1000);
			if (!batch.length) break;
			for (const record of batch) ingest(rt, record.value);
			from = (batch.at(-1)?.offset ?? from) + 1;
			rt.state.offsets[partition] = from;
			read += batch.length;
		}
	}
	if (!read) return;
	const size = rt.spec.mode === "upsert" ? rt.changed.size : rt.pending.length;
	if (size >= (rt.spec.batchRecords ?? 5000)) {
		clearTimeout(rt.timer);
		rt.timer = undefined;
		commit(rt);
		return;
	}
	rt.timer ??= setTimeout(() => {
		rt.timer = undefined;
		if (runtimes.get(rt.spec.id) === rt) commit(rt);
	}, rt.spec.flushMs ?? 200);
};

const lagOf = (spec: MaterializeSpec, offsets: Record<string, number>) => {
	const ends = endOffsets(spec.source) ?? {};
	const starts = startOffsets(spec.source) ?? {};
	return Object.entries(ends).reduce(
		(sum, [partition, end]) =>
			sum +
			Math.max(0, end - Math.max(offsets[partition] ?? 0, starts[partition] ?? 0)),
		0,
	);
};

const statusOf = async (spec: MaterializeSpec) => {
	const { id } = spec;
	const rt = runtimes.get(id);
	const state =
		rt?.state ??
		(await persistentMap<string, State>(NAMESPACE, id)).map.get("state") ??
		emptyState();
	return {
		id,
		source: spec.source,
		datasetRid: spec.datasetRid,
		mode: spec.mode,
		state: rt ? "RUNNING" : "STOPPED",
		recordsIn: state.recordsIn,
		rowsWritten: state.rowsWritten,
		rows: Object.keys(state.rows).length,
		transactions: state.transactions,
		objectEdits: state.objectEdits,
		lastTransactionRid: state.lastTransactionRid,
		lastFlushAt: state.lastFlushAt,
		pending: rt ? (spec.mode === "upsert" ? rt.changed.size : rt.pending.length) : 0,
		lag: lagOf(spec, state.offsets),
	};
};

export const materializationStatus = async (id: string) => {
	await load();
	const spec = specs.get(id);
	if (!spec || !mayManage(spec)) return undefined;
	return statusOf(spec);
};

export const defineMaterialization = async (input: unknown) => {
	await load();
	const spec = { ...validateMaterialization(input), createdBy: currentUser().id };
	const existing = specs.get(spec.id);
	if (existing) assertManage(existing);
	await assertSpecAccess(spec);
	if (runtimes.has(spec.id)) throw new Error("materialization is running, stop it first");
	specs.set(spec.id, spec);
	await saveSpecs();
	return materializationStatus(spec.id);
};

export const startMaterialization = async (id: string) => {
	await load();
	const spec = specs.get(id);
	if (!spec) throw new Error("materialization not found");
	assertManage(spec);
	await assertSpecAccess(spec);
	return launchMaterialization(spec);
};

const launchMaterialization = async (spec: MaterializeSpec) => {
	const { id } = spec;
	if (runtimes.has(id)) return statusOf(spec);
	const stored = (await persistentMap<string, State>(NAMESPACE, id)).map.get(
		"state",
	);
	const rt: Runtime = {
		spec,
		state: { ...emptyState(), ...stored },
		pending: [],
		changed: new Map(),
		before: new Map(),
		timer: undefined,
		unsubscribe: () => {},
		idle: Promise.resolve(),
	};
	runtimes.set(id, rt);
	rt.unsubscribe = subscribe(spec.source, () => pump(rt));
	pump(rt);
	await saveRunning();
	return statusOf(spec);
};

export const flushMaterialization = async (id: string) => {
	const rt = runtimes.get(id);
	if (!rt) return;
	clearTimeout(rt.timer);
	rt.timer = undefined;
	pump(rt);
	clearTimeout(rt.timer);
	rt.timer = undefined;
	commit(rt);
	await rt.idle;
};

export const stopMaterialization = async (id: string) => {
	await load();
	const spec = specs.get(id);
	if (!spec) throw new Error("materialization not found");
	assertManage(spec);
	const rt = runtimes.get(id);
	if (rt) {
		await flushMaterialization(id);
		rt.unsubscribe();
		runtimes.delete(id);
		await saveRunning();
	}
	return materializationStatus(id);
};

export const removeMaterialization = async (id: string) => {
	await load();
	const spec = specs.get(id);
	if (!spec) return false;
	assertManage(spec);
	await stopMaterialization(id);
	specs.delete(id);
	await saveSpecs();
	const { map, save } = await persistentMap<string, State>(NAMESPACE, id);
	map.clear();
	await save();
	return true;
};

export const listMaterializations = async () => {
	await load();
	return Promise.all(
		[...specs.values()].filter(mayManage).map((spec) => statusOf(spec)),
	);
};

export const resumeMaterializations = async () => {
	await load();
	const { map } = await persistentMap<string, boolean>(NAMESPACE, "running");
	for (const id of map.keys())
		if (specs.has(id) && streamByView(specs.get(id)?.source ?? ""))
			await launchMaterialization(specs.get(id) as MaterializeSpec).catch((error) =>
				console.error(`[stream-materialize] resume ${id} failed`, error),
			);
};

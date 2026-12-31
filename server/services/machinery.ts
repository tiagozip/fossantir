import { randomUUID } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { analyzeObjectEdits, discoverTransitions } from "../lib/autopilot-history";
import { fileRecords, findRecord } from "../lib/dataset-records";
import { isVirtual } from "../lib/dataset-rows";
import { nextRunTimes } from "../lib/cron";
import { type ObjectEdit, onObjectEdit, withEditOrigin } from "../lib/object-changes";
import { requireWrite } from "../lib/access";
import { byRid, me, now, resources, schemaOf } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { entryEdit } from "./objects-writeback";

const homeRid = "ri.compass.main.folder.home";

type Definition = { type: "v1" | "v2"; v1?: unknown; v2?: unknown };
type Process = {
	definition: Definition;
	metadata: {
		rid: string;
		version: number;
		createdBy: string;
		createdAt: string;
		updatedAt: string;
	};
};

type Workbench = {
	definition: unknown;
	metadata: {
		rid: string;
		version: number;
		createdBy: string;
		createdAt: string;
		updatedAt: string;
	};
};

const processes = new Map<string, Map<string, Process[]>>(
	Object.entries(
		(await kvGet<Record<string, Record<string, Process[]>>>(
			"machinery",
			"processes",
		)) ?? {},
	).map(([rid, branches]) => [rid, new Map(Object.entries(branches))]),
);
const saveProcesses = () =>
	kvSet(
		"machinery",
		"processes",
		Object.fromEntries(
			[...processes].map(([rid, branches]) => [
				rid,
				Object.fromEntries(branches),
			]),
		),
	);
const processName = (request: { name?: unknown }) =>
	typeof request.name === "string" && request.name.trim()
		? request.name.trim()
		: "Untitled process";
const workbenches = new Map<string, Workbench>(
	Object.entries(
		(await kvGet<Record<string, Workbench>>("machinery", "autopilot")) ?? {},
	),
);
const userSettings = new Map<string, unknown>(
	Object.entries(
		(await kvGet<Record<string, unknown>>("machinery", "autopilot-settings")) ??
			{},
	),
);
const saveWorkbenches = () =>
	kvSet("machinery", "autopilot", Object.fromEntries(workbenches));
const saveSettings = () =>
	kvSet("machinery", "autopilot-settings", Object.fromEntries(userSettings));
const prefix = "/machinery/api";

const invalid = (name: string) =>
	json(
		{ errorCode: "INVALID_ARGUMENT", errorName: `MachineryAutopilot:${name}` },
		{ status: 400 },
	);

const autopilot = async (ctx: Ctx, path: string) => {
	if (
		ctx.method === "POST" &&
		path ===
			"/autopilot-edits-history-analysis/get-analyzed-edits-history-for-object"
	)
		return json(await analyzeObjectEdits(await ctx.body()));
	if (
		ctx.method === "POST" &&
		path === "/autopilot-edits-history-analysis/get-transitions"
	)
		return json(await discoverTransitions(await ctx.body()));
	if (ctx.method === "POST" && path === "/autopilot/create") {
		const request = await ctx.body();
		const name = typeof request?.name === "string" ? request.name.trim() : "";
		if (!name) return invalid("InvalidName");
		const definition = request?.definition;
		if (
			!definition ||
			typeof definition !== "object" ||
			Array.isArray(definition)
		)
			return invalid("InvalidDefinition");
		const parent = byRid(String(request?.folderRid ?? ""));
		if (!parent) return notFound("Folder");
		if (
			resources.some((item) => item.parent === parent.rid && item.name === name)
		)
			return json(
				{ errorCode: "CONFLICT", errorName: "MachineryAutopilot:NameConflict" },
				{ status: 409 },
			);
		const rid = `ri.machinery..autopilot.${crypto.randomUUID()}`;
		const stamp = now();
		const metadata = {
			rid,
			version: 0,
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
		};
		workbenches.set(rid, { definition: structuredClone(definition), metadata });
		resources.push({
			rid,
			name,
			type: "autopilot",
			parent: parent.rid,
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
		});
		await saveWorkbenches();
		return json(metadata);
	}
	const match = /^\/autopilot\/([^/]+)\/(latest|update|userSettings)$/.exec(
		path,
	);
	if (!match) return undefined;
	const rid = decodeURIComponent(match[1]);
	const workbench = workbenches.get(rid);
	if (match[2] === "userSettings") {
		if (!workbench) return notFound("Autopilot");
		const settingsKey = `${rid}|${me.id}`;
		if (ctx.method === "GET")
			return json(userSettings.get(settingsKey) ?? {});
		if (ctx.method !== "POST") return undefined;
		userSettings.set(settingsKey, (await ctx.body()) ?? {});
		await saveSettings();
		return json({});
	}
	if (match[2] === "latest") {
		if (ctx.method !== "GET") return undefined;
		return workbench ? json(workbench) : notFound("Autopilot");
	}
	if (ctx.method !== "POST") return undefined;
	if (!workbench) return notFound("Autopilot");
	const request = await ctx.body();
	const definition = request?.definition;
	if (
		!definition ||
		typeof definition !== "object" ||
		Array.isArray(definition)
	)
		return invalid("InvalidDefinition");
	if (
		request.expectedVersion != null &&
		request.expectedVersion !== workbench.metadata.version
	)
		return json(
			{
				errorCode: "CONFLICT",
				errorName: "MachineryAutopilot:VersionConflict",
			},
			{ status: 409 },
		);
	const stamp = now();
	workbench.definition = structuredClone(definition);
	workbench.metadata = {
		...workbench.metadata,
		version: workbench.metadata.version + 1,
		updatedAt: stamp,
	};
	const resource = byRid(rid);
	if (resource) resource.updatedAt = stamp;
	await saveWorkbenches();
	return json(workbench.metadata);
};

const notFound = (thing: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: `MachineryProcessServiceV2:${thing}NotFound`,
		},
		{ status: 404 },
	);

const processNotFound = () =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Machinery:MachineryProcessNotFoundV2",
		},
		{ status: 404 },
	);

const touchResource = (rid: string, stamp: string) => {
	const resource = byRid(rid);
	if (resource) resource.updatedAt = stamp;
};

const legacy = async (ctx: Ctx, path: string) => {
	if (ctx.method === "POST" && path === "/process/create") {
		const request = await ctx.body();
		if (!request || typeof request !== "object" || Array.isArray(request))
			return invalid("InvalidRequest");
		const definition = request.definition ?? { type: "v2", v2: request.v2 };
		if (
			!["v1", "v2"].includes(definition?.type) ||
			!definition[definition.type]
		)
			return invalid("InvalidDefinition");
		return create(request, definition, "master");
	}
	const match = /^\/process\/([^/]+)$/.exec(path);
	if (!match) return undefined;
	const rid = decodeURIComponent(match[1]);
	const latest = processes.get(rid)?.get("master")?.at(-1);
	if (ctx.method === "GET") return latest ? json(latest) : processNotFound();
	if (ctx.method !== "POST") return undefined;
	return update(rid, "master", await ctx.body(), undefined);
};

const create = async (
	request: Record<string, unknown>,
	definition: Definition,
	branch: string,
) => {
	const folderRid = String(request.folderRid ?? request.parentRid ?? "");
	const parent = folderRid ? byRid(folderRid) : byRid(homeRid);
	if (!parent) return notFound("Parent");
	const name = processName(request);
	if (
		resources.some((item) => item.parent === parent.rid && item.name === name)
	)
		return json(
			{
				errorCode: "CONFLICT",
				errorName: "MachineryProcessServiceV2:NameConflict",
			},
			{ status: 409 },
		);
	const rid = `ri.machinery.main.process.${crypto.randomUUID()}`;
	const stamp = now();
	const process: Process = {
		definition: structuredClone(definition),
		metadata: {
			rid,
			version: 0,
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
		},
	};
	processes.set(rid, new Map([[branch, [process]]]));
	resources.push({
		rid,
		name,
		type: "machinery-process",
		parent: parent.rid,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	await saveProcesses();
	return json({ rid, ...process });
};

const update = async (
	rid: string,
	branch: string,
	request: Record<string, unknown> | undefined,
	versioned: string | undefined,
) => {
	const definition = (request as { definition?: Definition } | undefined)
		?.definition;
	if (
		!definition ||
		!["v1", "v2"].includes(definition.type) ||
		!definition[definition.type]
	)
		return json(
			{
				errorCode: "INVALID_ARGUMENT",
				errorName: "MachineryProcessServiceV2:InvalidDefinition",
			},
			{ status: 400 },
		);
	const history = processes.get(rid)?.get(branch);
	const latest = history?.at(-1);
	if (!history || !latest)
		return versioned ? notFound("Process") : processNotFound();
	if (
		request?.expectedVersion != null &&
		request.expectedVersion !== latest.metadata.version
	)
		return json(
			{
				errorCode: "CONFLICT",
				errorName: "MachineryProcessServiceV2:VersionConflict",
			},
			{ status: 409 },
		);
	const stamp = now();
	const process: Process = {
		definition: structuredClone(definition),
		metadata: {
			...latest.metadata,
			version: latest.metadata.version + 1,
			updatedAt: stamp,
		},
	};
	history.push(process);
	touchResource(rid, stamp);
	await saveProcesses();
	return json(process);
};

type Row = Record<string, string>;
type Guard = {
	property: string;
	operator: "equals" | "notEquals" | "isEmpty" | "isNotEmpty";
	value?: string;
};
type Timer = { cron: string; timeZone?: string };
type EdgeData = {
	guard?: Guard;
	set?: Record<string, string>;
	manualOnly?: boolean;
	timer?: Timer;
};
type GraphNode = { id: string; type?: string; data?: { value?: unknown } };
type GraphEdge = {
	id: string;
	type?: string;
	source: string;
	target: string;
	data?: EdgeData;
};
type Transition = EdgeData & { id: string; from: string; to: string };
type Machine = { states: Set<string>; transitions: Transition[] };
type Trigger = {
	type: "created" | "objectEdit" | "timer" | "manual" | "external";
	actor?: string;
	editKind?: ObjectEdit["kind"];
};
type HistoryEntry = {
	id: string;
	at: string;
	from: string | null;
	to: string;
	transitionId?: string;
	status: "applied" | "failed";
	trigger: Trigger;
	written: Row;
	problems?: string[];
};
type Instance = {
	rid: string;
	processRid: string;
	typeId: string;
	primaryKey: string;
	stateProperty: string;
	state: string;
	timers: Record<string, string>;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

const instances = new Map<string, Instance>(
	Object.entries(
		(await kvGet<Record<string, Instance>>("machinery", "instances")) ?? {},
	),
);
const histories = new Map<string, HistoryEntry[]>(
	Object.entries(
		(await kvGet<Record<string, HistoryEntry[]>>(
			"machinery",
			"instance-history",
		)) ?? {},
	),
);
const saveInstances = async () =>
	kvSet("machinery", "instances", Object.fromEntries(instances));
const saveHistories = async () =>
	kvSet("machinery", "instance-history", Object.fromEntries(histories));

const machineOf = (definition: Definition): Machine | undefined => {
	const graph = definition.v2 as
		| { nodes?: GraphNode[]; edges?: GraphEdge[] }
		| undefined;
	const nodes = graph?.nodes;
	const edges = graph?.edges;
	if (definition.type !== "v2" || !Array.isArray(nodes) || !Array.isArray(edges))
		return undefined;
	const names = new Map<string, string>();
	for (const node of nodes) {
		const value = node.data?.value;
		if (node.type === "stateValue" && typeof value === "string")
			names.set(node.id, value);
	}
	const transitions = edges.flatMap((edge): Transition[] => {
		const from = names.get(edge.source);
		const to = names.get(edge.target);
		return edge.type === "stateToState" && from !== undefined && to !== undefined
			? [{ ...edge.data, id: edge.id, from, to }]
			: [];
	});
	return { states: new Set(names.values()), transitions };
};

const machineFor = (processRid: string) => {
	const definition = processes.get(processRid)?.get("master")?.at(-1)?.definition;
	return definition ? machineOf(definition) : undefined;
};

const comparisons: Record<
	Guard["operator"],
	(value: string, expected: string) => boolean
> = {
	equals: (value, expected) => value === expected,
	notEquals: (value, expected) => value !== expected,
	isEmpty: (value) => value === "",
	isNotEmpty: (value) => value !== "",
};

const passes = (guard: Guard | undefined, row: Row) =>
	!guard ||
	(comparisons[guard.operator]?.(row[guard.property] ?? "", guard.value ?? "") ??
		false);

const objectTypeOf = (typeId: string) => {
	const dataset = resources.find(
		(item) => item.type === "dataset" && item.name === typeId,
	);
	const fields = dataset ? schemaOf(dataset.rid)?.fields : undefined;
	return dataset && fields?.length
		? { datasetRid: dataset.rid, primaryKey: fields[0].name, fields }
		: undefined;
};

const rowNow = (typeId: string, primaryKey: string) => {
	const type = objectTypeOf(typeId);
	return type
		? (fileRecords(type.datasetRid).find(
				(row) => row[type.primaryKey] === primaryKey,
			) as Row | undefined)
		: undefined;
};

const rowOf = async (typeId: string, primaryKey: string) => {
	const type = objectTypeOf(typeId);
	if (!type) return undefined;
	if (!isVirtual(type.datasetRid)) return rowNow(typeId, primaryKey);
	return (await findRecord(type.datasetRid, type.primaryKey, primaryKey).catch(
		() => undefined,
	)) as Row | undefined;
};

const nextFire = (timer: Timer, from: Date) => {
	try {
		return nextRunTimes(timer.cron, timer.timeZone ?? "UTC", 1, from)[0]?.toISOString();
	} catch {
		return undefined;
	}
};

const scheduleTimers = (instance: Instance, machine: Machine, from: Date) => {
	instance.timers = Object.fromEntries(
		machine.transitions.flatMap((transition) => {
			const at =
				transition.from === instance.state && transition.timer
					? nextFire(transition.timer, from)
					: undefined;
			return at ? [[transition.id, at]] : [];
		}),
	);
};

const record = (
	instance: Instance,
	entry: Omit<HistoryEntry, "id" | "at">,
): HistoryEntry => {
	const stamped = { ...entry, id: randomUUID(), at: now() };
	histories.set(instance.rid, [...(histories.get(instance.rid) ?? []), stamped]);
	void saveHistories();
	return stamped;
};

const move = (
	instance: Instance,
	machine: Machine,
	transition: Transition,
	trigger: Trigger,
) => {
	const type = objectTypeOf(instance.typeId);
	const written: Row = {
		...transition.set,
		[instance.stateProperty]: transition.to,
	};
	const outcome = type
		? withEditOrigin(instance.rid, () =>
				entryEdit(instance.typeId, "modify", {
					[type.primaryKey]: instance.primaryKey,
					...written,
				}),
			)
		: { ok: false as const, problems: ["object type not found"] };
	const from = instance.state;
	const entry = record(instance, {
		from,
		to: transition.to,
		transitionId: transition.id,
		status: outcome.ok ? "applied" : "failed",
		trigger,
		written,
		problems: outcome.ok ? undefined : outcome.problems,
	});
	if (outcome.ok) {
		instance.state = transition.to;
		instance.updatedAt = now();
		scheduleTimers(instance, machine, new Date());
		void saveInstances();
	}
	return entry;
};

const advance = (instance: Instance, machine: Machine, edit: ObjectEdit) => {
	const after = edit.after;
	if (!after) return;
	const current = after[instance.stateProperty];
	if (machine.states.has(current) && current !== instance.state) {
		record(instance, {
			from: instance.state,
			to: current,
			status: "applied",
			trigger: { type: "external", editKind: edit.kind },
			written: {},
		});
		instance.state = current;
		instance.updatedAt = now();
		scheduleTimers(instance, machine, new Date());
		void saveInstances();
	}
	let snapshot: Row = after;
	for (let step = 0; step < 16; step++) {
		const transition = machine.transitions.find(
			(item) =>
				item.from === instance.state &&
				!item.manualOnly &&
				!item.timer &&
				passes(item.guard, snapshot),
		);
		if (!transition) return;
		const entry = move(instance, machine, transition, {
			type: "objectEdit",
			editKind: edit.kind,
		});
		if (entry.status !== "applied") return;
		snapshot = rowNow(instance.typeId, instance.primaryKey) ?? snapshot;
	}
};

onObjectEdit((edit) => {
	for (const instance of instances.values()) {
		if (
			instance.typeId !== edit.typeId ||
			instance.primaryKey !== edit.primaryKey ||
			edit.origin?.includes(instance.rid)
		)
			continue;
		const machine = machineFor(instance.processRid);
		if (machine) advance(instance, machine, edit);
	}
});

export const runDueTimers = async (at = new Date()) => {
	for (const instance of instances.values()) {
		const machine = machineFor(instance.processRid);
		if (!machine) continue;
		for (const [transitionId, fireAt] of Object.entries(instance.timers)) {
			if (Date.parse(fireAt) > at.getTime()) continue;
			const transition = machine.transitions.find(
				(item) => item.id === transitionId && item.from === instance.state,
			);
			const row = await rowOf(instance.typeId, instance.primaryKey);
			const moved =
				transition && row && passes(transition.guard, row)
					? move(instance, machine, transition, { type: "timer" })
					: undefined;
			if (moved?.status === "applied") break;
			const next = transition?.timer ? nextFire(transition.timer, at) : undefined;
			if (next) instance.timers[transitionId] = next;
			else delete instance.timers[transitionId];
			void saveInstances();
		}
	}
};
setInterval(() => void runDueTimers(), 1000).unref();

const instanceNotFound = () =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
		},
		{ status: 404 },
	);

const machineError = (
	status: number,
	errorName: string,
	parameters: Record<string, unknown> = {},
) =>
	json(
		{
			errorCode:
				status === 404 ? "NOT_FOUND" : status === 409 ? "CONFLICT" : "INVALID_ARGUMENT",
			errorName,
			parameters,
		},
		{ status },
	);

const instanceView = (instance: Instance) => {
	const machine = machineFor(instance.processRid);
	return {
		...instance,
		allowedTransitions: (machine?.transitions ?? [])
			.filter((transition) => transition.from === instance.state)
			.map((transition) => ({
				id: transition.id,
				to: transition.to,
				manualOnly: transition.manualOnly ?? false,
				timed: Boolean(transition.timer),
			})),
	};
};

const createInstance = async (
	processRid: string,
	request: Record<string, unknown> | undefined,
) => {
	const typeId = request?.typeId;
	const primaryKey = request?.primaryKey;
	const stateProperty = request?.stateProperty;
	if (
		typeof typeId !== "string" ||
		typeof primaryKey !== "string" ||
		typeof stateProperty !== "string"
	)
		return machineError(400, "Default:InvalidArgument");
	if (!processes.has(processRid)) return processNotFound();
	const machine = machineFor(processRid);
	if (!machine) return machineError(400, "Default:InvalidArgument");
	const type = objectTypeOf(typeId);
	if (!type) return machineError(404, "Default:NotFound");
	if (!type.fields.some((field) => field.name === stateProperty))
		return machineError(400, "Default:InvalidArgument");
	await requireWrite(type.datasetRid);
	const row = await rowOf(typeId, primaryKey);
	if (!row) return machineError(404, "Default:NotFound");
	if (!machine.states.has(row[stateProperty]))
		return machineError(409, "Default:Conflict");
	const duplicate = [...instances.values()].some(
		(item) =>
			item.processRid === processRid &&
			item.typeId === typeId &&
			item.primaryKey === primaryKey,
	);
	if (duplicate) return machineError(409, "Default:Conflict");
	const stamp = now();
	const instance: Instance = {
		rid: `ri.machinery.main.process-instance.${randomUUID()}`,
		processRid,
		typeId,
		primaryKey,
		stateProperty,
		state: row[stateProperty],
		timers: {},
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	};
	scheduleTimers(instance, machine, new Date(stamp));
	instances.set(instance.rid, instance);
	record(instance, {
		from: null,
		to: instance.state,
		status: "applied",
		trigger: { type: "created", actor: me.id },
		written: {},
	});
	void saveInstances();
	return json(instanceView(instance));
};

const manualTransition = async (
	instance: Instance,
	request: Record<string, unknown> | undefined,
) => {
	const machine = machineFor(instance.processRid);
	if (!machine) return machineError(400, "Default:InvalidArgument");
	const transition = machine.transitions.find(
		(item) =>
			item.from === instance.state &&
			(typeof request?.transitionId === "string"
				? item.id === request.transitionId
				: item.to === request?.to),
	);
	if (!transition) return machineError(409, "Default:Conflict");
	const target = objectTypeOf(instance.typeId);
	if (target) await requireWrite(target.datasetRid);
	const row = await rowOf(instance.typeId, instance.primaryKey);
	if (!row) return machineError(404, "Default:NotFound");
	if (!passes(transition.guard, row))
		return machineError(409, "Default:Conflict", {
			transitionId: transition.id,
		});
	const entry = move(instance, machine, transition, {
		type: "manual",
		actor: me.id,
	});
	return entry.status === "applied"
		? json(entry)
		: machineError(409, "Default:Conflict", {
				problems: entry.problems ?? [],
			});
};

const instanceRoutes = async (ctx: Ctx, path: string) => {
	const created = /^\/v2\/process\/([^/]+)\/instances\/create$/.exec(path);
	if (created)
		return ctx.method === "POST"
			? createInstance(decodeURIComponent(created[1]), await ctx.body())
			: undefined;
	const match =
		/^\/v2\/process\/([^/]+)\/instances\/([^/]+)\/(state|history|transition)$/.exec(
			path,
		);
	if (!match) return undefined;
	const instance = instances.get(decodeURIComponent(match[2]));
	if (!instance || instance.processRid !== decodeURIComponent(match[1]))
		return instanceNotFound();
	if (match[3] === "state" && ctx.method === "GET")
		return json(instanceView(instance));
	if (match[3] === "history" && ctx.method === "GET")
		return json({ history: histories.get(instance.rid) ?? [] });
	if (match[3] === "transition" && ctx.method === "POST")
		return manualTransition(instance, await ctx.body());
	return undefined;
};

export default {
	name: "machinery",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const handled =
			(await autopilot(ctx, path)) ??
			(await legacy(ctx, path)) ??
			(await instanceRoutes(ctx, path));
		if (handled) return handled;
		const match = /^\/v2\/process\/([^/]+)\/(latest|update)$/.exec(path);
		if (ctx.method === "GET" && match?.[2] === "latest") {
			const history = processes
				.get(decodeURIComponent(match[1]))
				?.get(ctx.url.searchParams.get("branchRid") || "master");
			const process = history?.at(-1);
			return process ? json(process) : processNotFound();
		}
		if (ctx.method === "POST" && path === "/autopilot/getBulkObjectSetName") {
			const request = await ctx.body();
			const names = Object.fromEntries(
				(request?.objectSetsWithContext ?? []).flatMap(
					({ objectSetRid }: { objectSetRid: string }) => {
						const resource = byRid(objectSetRid);
						return resource ? [[objectSetRid, { name: resource.name }]] : [];
					},
				),
			);
			return json({ names });
		}
		if (ctx.method === "POST" && path === "/machinery-edits-history/create") {
			const request = await ctx.body();
			const parent = byRid(String(request?.parentRid ?? ""));
			if (!parent) return notFound("Parent");
			const rid = `ri.machinery.main.edits-history-materialization.${crypto.randomUUID()}`;
			return json({ rid });
		}
		if (ctx.method !== "POST") return undefined;
		if (
			path !== "/v2/process/create" &&
			path !== "/v2/process/rollback" &&
			match?.[2] !== "update"
		)
			return undefined;
		const request = await ctx.body();
		if (!request || typeof request !== "object" || Array.isArray(request))
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "MachineryProcessServiceV2:InvalidRequest",
				},
				{ status: 400 },
			);
		const branch =
			request.versionLocator?.type === "latestOnBranch"
				? request.versionLocator.latestOnBranch
				: (request.branchRid ?? "master");
		if (typeof branch !== "string")
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "MachineryProcessServiceV2:InvalidBranch",
				},
				{ status: 400 },
			);
		if (path === "/v2/process/rollback") {
			const rid = request.rid ?? request.processRid;
			const history = processes.get(rid)?.get(branch);
			const latest = history?.at(-1);
			if (!history || !latest) return processNotFound();
			const target = history.find(
				(process) =>
					process.metadata.version ===
					(request.version ?? request.targetVersion),
			);
			if (!target) return notFound("ProcessVersion");
			const stamp = now();
			const process = {
				definition: structuredClone(target.definition),
				metadata: {
					...latest.metadata,
					version: latest.metadata.version + 1,
					updatedAt: stamp,
				},
			};
			history.push(process);
			touchResource(rid, stamp);
			await saveProcesses();
			return json(process);
		}
		const definition = request.definition;
		if (
			!definition ||
			!["v1", "v2"].includes(definition.type) ||
			!definition[definition.type]
		)
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "MachineryProcessServiceV2:InvalidDefinition",
				},
				{ status: 400 },
			);
		if (path === "/v2/process/create")
			return create(request, definition, branch);
		if (!match) return undefined;
		return update(decodeURIComponent(match[1]), branch, request, "v2");
	},
} satisfies Service;

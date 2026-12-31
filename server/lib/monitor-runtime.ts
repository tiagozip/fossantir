import { kvGet } from "../db";
import {
	objectRidsOfDefinition,
	objectSetDefinitionOf,
} from "../services/object-set-service";
import { type ObjectEdit, changedProperties } from "./object-changes";

export type ChangeKind = "ALL_OBJECTS" | "ADDED" | "REMOVED" | "MODIFIED";

export type EventSpec = {
	objectSetRid: string;
	kind: ChangeKind;
	propertiesModified: string[];
	includeAdded: boolean;
	includeRemoved: boolean;
};

export type MonitorSchedule = { cronExpression: string; timeZone: string };

export type Affected = {
	objectRid: string;
	objectTypeRid: string;
	change: "ADDED" | "REMOVED" | "MODIFIED" | "PRESENT";
};

export type Evaluation = {
	current: Set<string>;
	affected: Affected[];
};

type Doc = Record<string, any>;

const kinds: Record<string, ChangeKind> = {
	OBJECT_ADDED: "ADDED",
	OBJECT_REMOVED: "REMOVED",
	OBJECT_MODIFIED: "MODIFIED",
	ALL_OBJECTS: "ALL_OBJECTS",
};

const v2Kinds: Record<string, ChangeKind> = {
	allObjects: "ALL_OBJECTS",
	added: "ADDED",
	removed: "REMOVED",
	modified: "MODIFIED",
};

const specOfEvent = (event: Doc | undefined): EventSpec | undefined => {
	const eventType = event?.eventType;
	if (!eventType || typeof eventType !== "object") return undefined;
	if (eventType.type === "objectSetEvent") {
		const body = eventType.objectSetEvent ?? {};
		const v2 = body.eventTypeV2;
		const modified = v2?.type === "modified" ? (v2.modified ?? {}) : {};
		const kind =
			body.eventType === "OBJECT_MODIFIED" && v2?.type
				? (v2Kinds[v2.type] ?? "MODIFIED")
				: kinds[body.eventType];
		if (!kind || typeof body.versionedObjectSetRid !== "string")
			return undefined;
		return {
			objectSetRid: body.versionedObjectSetRid,
			kind,
			propertiesModified: modified.propertiesModified ?? [],
			includeAdded: modified.shouldMonitorObjectsAdded === true,
			includeRemoved: modified.shouldMonitorObjectsRemoved === true,
		};
	}
	if (eventType.type === "notSavedObjectSetEvent") {
		const body = eventType.notSavedObjectSetEvent ?? {};
		const kind = v2Kinds[body.eventType?.type];
		if (!kind || typeof body.objectSetRid !== "string") return undefined;
		const modified = body.eventType?.modified ?? {};
		return {
			objectSetRid: body.objectSetRid,
			kind,
			propertiesModified: modified.propertiesModified ?? [],
			includeAdded: modified.shouldMonitorObjectsAdded === true,
			includeRemoved: modified.shouldMonitorObjectsRemoved === true,
		};
	}
	return undefined;
};

const scheduleOf = (value: Doc | undefined): MonitorSchedule | undefined =>
	typeof value?.cronExpression === "string"
		? { cronExpression: value.cronExpression, timeZone: value.timeZone ?? "UTC" }
		: undefined;

export const specOfLogic = (logic: unknown) => {
	const body = logic as Doc | undefined;
	if (!body || typeof body !== "object") return undefined;
	if (body.type === "event") {
		const spec = specOfEvent(body.event);
		return spec ? { spec } : undefined;
	}
	if (body.type === "scheduledEvent") {
		const spec = specOfEvent(body.scheduledEvent?.event);
		return spec
			? { spec, schedule: scheduleOf(body.scheduledEvent?.schedule) }
			: undefined;
	}
	if (body.type === "automationDependency") {
		const spec = specOfEvent(body.automationDependency?.event);
		return spec ? { spec } : undefined;
	}
	return undefined;
};

export const scheduleOfLogic = (logic: unknown) => {
	const body = logic as Doc | undefined;
	if (body?.type === "schedule") return scheduleOf(body.schedule);
	if (body?.type === "scheduledEvent")
		return scheduleOf(body.scheduledEvent?.schedule);
	return undefined;
};

export const definitionOfSet = async (rid: string) => {
	const saved = objectSetDefinitionOf(rid);
	if (saved) return saved;
	const versioned = await kvGet<Record<string, Doc>>("hubble", "objects");
	const data = versioned?.[rid];
	if (!data) return undefined;
	return data.objectSet ?? data.definition ?? data;
};

export const currentRids = async (rid: string) => {
	const definition = await definitionOfSet(rid);
	if (!definition) return undefined;
	return new Set(await objectRidsOfDefinition(definition));
};

const typeRidOf = (objectRid: string) => {
	const match = objectRid.match(/^ri\.phonograph2-objects\.main\.object\.([^.]+)\./);
	return match ? `ri.ontology.main.object-type.${match[1]}` : "";
};

const affectedOf = (rids: Iterable<string>, change: Affected["change"]) =>
	[...rids].map((objectRid) => ({
		objectRid,
		objectTypeRid: typeRidOf(objectRid),
		change,
	}));

const minus = (left: Set<string>, right: Set<string>) =>
	[...left].filter((rid) => !right.has(rid));

export const evaluate = (
	spec: EventSpec,
	previous: Set<string>,
	current: Set<string>,
	edits: ObjectEdit[] = [],
): Affected[] => {
	if (spec.kind === "ALL_OBJECTS") return affectedOf(current, "PRESENT");
	const added = minus(current, previous);
	const removed = minus(previous, current);
	if (spec.kind === "ADDED") return affectedOf(added, "ADDED");
	if (spec.kind === "REMOVED") return affectedOf(removed, "REMOVED");
	const modified = new Set<string>();
	for (const edit of edits) {
		if (edit.kind !== "modify") continue;
		if (!previous.has(edit.objectRid) || !current.has(edit.objectRid)) continue;
		const changed = changedProperties(edit);
		const relevant =
			spec.propertiesModified.length === 0
				? changed.length > 0
				: changed.some((name) => spec.propertiesModified.includes(name));
		if (relevant) modified.add(edit.objectRid);
	}
	return [
		...affectedOf(modified, "MODIFIED"),
		...(spec.includeAdded ? affectedOf(added, "ADDED") : []),
		...(spec.includeRemoved ? affectedOf(removed, "REMOVED") : []),
	];
};

type Json = unknown;
type JsonObject = Record<string, Json>;

const absent = Symbol("absent");
type Slot = Json | typeof absent;

const isObject = (value: Json): value is JsonObject =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const same = (a: Slot, b: Slot) =>
	a === b ||
	(a !== absent && b !== absent && JSON.stringify(a) === JSON.stringify(b));

const identity = (item: Json) => {
	if (typeof item === "string" || typeof item === "number") return String(item);
	if (!isObject(item)) return undefined;
	const key = item.id ?? item.i ?? item.key;
	return typeof key === "string" || typeof key === "number"
		? `#${key}`
		: undefined;
};

const mergeList = (base: Json[], head: Json[], incoming: Json[]) => {
	const ids = [base, head, incoming].map((list) => list.map(identity));
	if (ids.some((list) => list.some((id) => id === undefined))) return incoming;
	const [baseIds, headIds, incomingIds] = ids as string[][];
	const removedByHead = new Set(baseIds.filter((id) => !headIds.includes(id)));
	const byId = new Map(head.map((item, index) => [headIds[index], item]));
	const baseById = new Map(base.map((item, index) => [baseIds[index], item]));
	const merged = incoming
		.map((item, index) => {
			const id = incomingIds[index];
			if (!baseById.has(id) || !byId.has(id)) return item;
			return mergeValue(baseById.get(id), byId.get(id), item);
		})
		.filter((_, index) => !removedByHead.has(incomingIds[index]));
	const removedByIncoming = new Set(
		baseIds.filter((id) => !incomingIds.includes(id)),
	);
	for (const [index, id] of headIds.entries()) {
		if (incomingIds.includes(id) || removedByIncoming.has(id)) continue;
		merged.push(head[index]);
	}
	return merged;
};

const counterKey = /count(er)?$|CountMap$/i;

function mergeValue(base: Slot, head: Slot, incoming: Slot, key = ""): Slot {
	if (
		typeof base === "number" &&
		typeof head === "number" &&
		typeof incoming === "number" &&
		counterKey.test(key) &&
		head > base &&
		incoming > base
	)
		return head + incoming - base;
	if (same(base, head)) return incoming;
	if (same(base, incoming)) return head;
	if (same(head, incoming) && !(isObject(head) && isObject(base)))
		return incoming;
	if (isObject(head) && isObject(incoming))
		return mergeObject(isObject(base) ? base : {}, head, incoming, key);
	if (Array.isArray(head) && Array.isArray(incoming))
		return mergeList(Array.isArray(base) ? base : [], head, incoming);
	return incoming;
}

function mergeObject(
	base: JsonObject,
	head: JsonObject,
	incoming: JsonObject,
	parentKey: string,
) {
	const result: JsonObject = {};
	const keys = new Set([
		...Object.keys(incoming),
		...Object.keys(head),
		...Object.keys(base),
	]);
	for (const key of keys) {
		const value = mergeValue(
			key in base ? base[key] : absent,
			key in head ? head[key] : absent,
			key in incoming ? incoming[key] : absent,
			parentKey === "idCountMap" ? "idCountMap" : key,
		);
		if (value !== absent) result[key] = value;
	}
	return result;
}

export const identifierName = (count: number) => {
	let name = "";
	let rest = count;
	do {
		name = String.fromCharCode(65 + (rest % 26)) + name;
		rest = Math.floor(rest / 26) - 1;
	} while (rest >= 0);
	return name;
};

const identifierCount = (name: string) =>
	[...name].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0) - 1;

const entities = (state: JsonObject) => {
	const store = state.appEntityStore;
	if (!isObject(store) || !isObject(store.appEntity)) return undefined;
	const map = store.appEntity.serializedMap;
	return isObject(map) ? (map as Record<string, JsonObject>) : undefined;
};

const identifierMap = (state: JsonObject, id: string) => {
	const children = entities(state)?.[id]?.children;
	if (!isObject(children) || !isObject(children.identifierMap)) return {};
	const map = children.identifierMap.map;
	return isObject(map) ? (map as Record<string, string>) : {};
};

const mergeIdentifierMap = (
	base: Record<string, string>,
	head: Record<string, string>,
	incoming: Record<string, string>,
	known: Record<string, unknown>,
) => {
	const baseRids = new Set(Object.values(base));
	const headRids = new Set(Object.values(head));
	const incomingRids = new Set(Object.values(incoming));
	const keep = (rid: string) =>
		rid in known &&
		!(baseRids.has(rid) && (!headRids.has(rid) || !incomingRids.has(rid)));
	const result: Record<string, string> = {};
	const placed = new Set<string>();
	const pending: string[] = [];
	for (const source of [incoming, head])
		for (const [name, rid] of Object.entries(source)) {
			if (placed.has(rid) || !keep(rid)) continue;
			placed.add(rid);
			if (name in result) pending.push(rid);
			else result[name] = rid;
		}
	let highest = Math.max(-1, ...Object.keys(result).map(identifierCount));
	for (const rid of pending) {
		highest += 1;
		result[identifierName(highest)] = rid;
	}
	return { map: result, highest };
};

const reassignIdentifiers = (
	base: JsonObject,
	head: JsonObject,
	incoming: JsonObject,
	merged: JsonObject,
) => {
	const known = entities(merged) ?? {};
	let highest = -1;
	for (const [id, entity] of Object.entries(known)) {
		const children = entity?.children;
		if (!isObject(children) || !isObject(children.identifierMap)) continue;
		const result = mergeIdentifierMap(
			identifierMap(base, id),
			identifierMap(head, id),
			identifierMap(incoming, id),
			known,
		);
		children.identifierMap.map = result.map;
		highest = Math.max(highest, result.highest);
	}
	const store = merged.appEntityStore;
	if (!isObject(store) || !isObject(store.globalState)) return;
	const counters = store.globalState.counters;
	if (!isObject(counters)) return;
	const current = Number(counters.globalIdentifierCount ?? 0);
	counters.globalIdentifierCount = Math.max(current, highest + 1);
};

const nodeLocations = (state: JsonObject, id: string) => {
	const graph = entities(state)?.[id]?.configuration;
	if (!isObject(graph) || !isObject(graph.graphEntity)) return undefined;
	const version = Object.values(graph.graphEntity).find(isObject);
	return version && isObject(version.nodeLocations)
		? (version.nodeLocations as Record<string, { x: number; y: number }>)
		: undefined;
};

const separateNewNodes = (
	base: JsonObject,
	head: JsonObject,
	merged: JsonObject,
) => {
	for (const id of Object.keys(entities(merged) ?? {})) {
		const locations = nodeLocations(merged, id);
		const headLocations = nodeLocations(head, id);
		if (!locations || !headLocations) continue;
		const baseLocations = nodeLocations(base, id) ?? {};
		const moved = Object.keys(headLocations).filter(
			(node) => !(node in baseLocations) && node in locations,
		);
		const taken = new Set(
			Object.entries(locations)
				.filter(([node]) => !moved.includes(node))
				.map(([, location]) => `${location.x},${location.y}`),
		);
		for (const node of moved) {
			const location = locations[node];
			if (typeof location?.y !== "number") continue;
			while (taken.has(`${location.x},${location.y}`)) location.y += 160;
			taken.add(`${location.x},${location.y}`);
		}
	}
};

export const mergeQuiverStates = (
	base: string,
	head: string,
	incoming: string,
) => {
	const [b, h, i] = [base, head, incoming].map((value) => JSON.parse(value));
	if (!isObject(b) || !isObject(h) || !isObject(i)) return incoming;
	const merged = mergeObject(b, h, i, "");
	if (isObject(i.stateHistory)) merged.stateHistory = i.stateHistory;
	reassignIdentifiers(b, h, i, merged);
	separateNewNodes(b, h, merged);
	return JSON.stringify(merged);
};

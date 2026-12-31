import { type LinkType, linkedObjectPage, linkTypes, type Obj } from "./api";
import { allLinkedObjects } from "./graph-linked-pages";

type Source = { id: string; obj: Obj };
type Connection = { id: string; from: string; to: string; label: string };
export const objectId = (object: Obj) => `${object.__apiName}:${object.__primaryKey}`;

export const relatedObjectTypes = (links: LinkType[]) => [...new Set(links.map((link) => link.objectTypeApiName))];

const defaultApi = {
	linkTypes: (type: string) => linkTypes(type, true),
	linkedObjects: allLinkedObjects,
};
type Api = typeof defaultApi;

export const searchRelatedObjects = async (
	sources: Source[],
	targetType?: string,
	api: Api = defaultApi,
	onlyKnown?: ReadonlySet<string>,
) => {
	const objects = new Map<string, Obj>();
	const connections = new Map<string, Connection>();
	for (const source of sources) {
		const outgoing = await api.linkTypes(source.obj.__apiName);
		for (const link of outgoing.filter((entry) => !targetType || entry.objectTypeApiName === targetType)) {
			const linked = await api.linkedObjects(source.obj.__apiName, source.obj.__primaryKey, link.apiName);
			for (const object of linked) {
				const target = objectId(object);
				if (onlyKnown && (!onlyKnown.has(target) || target === source.id)) continue;
				objects.set(target, object);
				const [from, to] = [source.id, target].sort();
				const id = `${from}|${to}|${link.apiName}`;
				connections.set(id, { id, from: source.id, to: target, label: link.displayName });
			}
		}
	}
	return { objects: [...objects.values()], connections: [...connections.values()] };
};

export const shortestPath = async (from: Source, to: Source, api: Api = defaultApi, maxDepth = 4, maxObjects = 400) => {
	const parents = new Map<string, { parent: string; label: string; obj: Obj }>();
	const seen = new Set([from.id]);
	let frontier: Source[] = [from];
	let visited = 0;
	for (let depth = 0; depth < maxDepth && frontier.length && visited < maxObjects; depth++) {
		const next: Source[] = [];
		for (const source of frontier) {
			for (const link of await api.linkTypes(source.obj.__apiName)) {
				for (const object of await api.linkedObjects(source.obj.__apiName, source.obj.__primaryKey, link.apiName)) {
					const id = objectId(object);
					if (seen.has(id)) continue;
					seen.add(id);
					visited++;
					parents.set(id, { parent: source.id, label: link.displayName, obj: object });
					if (id === to.id) return pathFrom(parents, from.id, to.id);
					next.push({ id, obj: object });
				}
			}
		}
		frontier = next;
	}
	return { objects: [] as Obj[], connections: [] as Connection[] };
};

const pathFrom = (parents: Map<string, { parent: string; label: string; obj: Obj }>, start: string, end: string) => {
	const objects: Obj[] = [];
	const connections: Connection[] = [];
	for (let id = end; id !== start; ) {
		const step = parents.get(id);
		if (!step) break;
		objects.push(step.obj);
		const [a, b] = [step.parent, id].sort();
		connections.push({ id: `${a}|${b}|${step.label}`, from: step.parent, to: id, label: step.label });
		id = step.parent;
	}
	return { objects: objects.reverse(), connections: connections.reverse() };
};

export const isEventType = (type?: { properties: Record<string, { dataType: { type: string } }> }) =>
	!!type && Object.values(type.properties).some(({ dataType }) => dataType.type === "date" || dataType.type === "timestamp");

type CountApi = {
	linkTypes: (type: string) => Promise<LinkType[]>;
	linkedPage: (type: string, pk: string, link: string) => Promise<{ data: Obj[]; nextPageToken?: string | null }>;
};

export const countPageSize = 50;

const countApi: CountApi = {
	linkTypes: (type) => linkTypes(type),
	linkedPage: (type, pk, link) => linkedObjectPage(type, pk, link, undefined, undefined, countPageSize),
};

export type RelatedCounts = Map<string, { ids: Set<string>; more: boolean }>;

export const countRelatedObjects = async (sources: Source[], known: ReadonlySet<string>, api: CountApi = countApi, limit = 25) => {
	const counts: RelatedCounts = new Map();
	for (const source of sources.slice(0, limit)) {
		for (const link of await api.linkTypes(source.obj.__apiName)) {
			const page = await api.linkedPage(source.obj.__apiName, source.obj.__primaryKey, link.apiName).catch(() => undefined);
			if (!page) continue;
			const entry = counts.get(link.objectTypeApiName) ?? { ids: new Set<string>(), more: false };
			for (const object of page.data) {
				const id = objectId(object);
				if (!known.has(id)) entry.ids.add(id);
			}
			if (page.nextPageToken) entry.more = true;
			counts.set(link.objectTypeApiName, entry);
		}
	}
	return counts;
};

export const countLabel = (entry?: { ids: Set<string>; more: boolean }) => (entry ? `${entry.ids.size}${entry.more ? "+" : ""}` : undefined);

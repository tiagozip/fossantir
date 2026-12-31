import type { VideoDetection } from "./video-detections";

const ONTOLOGY = "/api/v2/ontologies/fossantir";

export type Obj = Record<string, unknown> & { __apiName: string; __primaryKey: string; __title?: string };
export type PropertyDef = { dataType: { type: string }; displayName?: string };
export type ObjectType = {
	apiName: string;
	displayName: string;
	pluralDisplayName?: string;
	description?: string;
	primaryKey: string;
	titleProperty?: string;
	icon?: { name?: string; color?: string };
	properties: Record<string, PropertyDef>;
};
export type LinkType = {
	apiName: string;
	displayName: string;
	objectTypeApiName: string;
	cardinality: "ONE" | "MANY";
};
export type Saved = { id: string; createdAt: string; updatedAt: string; createdBy?: string; updatedBy?: string } & Record<string, unknown>;

const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
	const response = await fetch(path, {
		...init,
		credentials: "same-origin",
		headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
	});
	if (!response.ok) throw new Error(`${response.status} ${path}`);
	if (response.status === 204) return undefined as T;
	return response.json() as Promise<T>;
};

const typeCache = new Map<string, Promise<ObjectType[]>>();
const linkCache = new Map<string, Promise<LinkType[]>>();

export const objectTypes = () => {
	const cached = typeCache.get("all");
	if (cached) return cached;
	const loaded = request<{ data: ObjectType[] }>(`${ONTOLOGY}/objectTypes?pageSize=500`)
		.then((r) => r.data)
		.catch((error) => {
			typeCache.delete("all");
			throw error;
		});
	typeCache.set("all", loaded);
	return loaded;
};

export const linkTypes = (type: string, throwOnError = false) => {
	const cached = linkCache.get(type);
	if (cached) return throwOnError ? cached : cached.catch(() => []);
	const loaded = request<{ data: LinkType[] }>(`${ONTOLOGY}/objectTypes/${type}/outgoingLinkTypes`)
		.then((r) => r.data)
		.catch((error) => {
			linkCache.delete(type);
			throw error;
		});
	linkCache.set(type, loaded);
	return throwOnError ? loaded : loaded.catch(() => []);
};

export const listObjects = (type: string, pageSize = 500, pageToken?: string, signal?: AbortSignal) => {
	const params = new URLSearchParams({ pageSize: String(pageSize) });
	if (pageToken) params.set("pageToken", pageToken);
	return request<{ data: Obj[]; totalCount?: string; nextPageToken?: string | null }>(`${ONTOLOGY}/objects/${type}?${params}`, { signal });
};

export const listObjectsOrNone = (type: string, pageSize = 500) =>
	listObjects(type, pageSize).catch((error: Error) => (error.message.startsWith("404 ") ? { data: [] as Obj[] } : Promise.reject(error)));

export const getObject = (type: string, pk: string) =>
	request<Obj>(`${ONTOLOGY}/objects/${type}/${encodeURIComponent(pk)}`);

export const linkedObjectPage = (type: string, pk: string, link: string, pageToken?: string, signal?: AbortSignal, pageSize = 200) => {
	const params = new URLSearchParams({ pageSize: String(pageSize) });
	if (pageToken) params.set("pageToken", pageToken);
	return request<{ data: Obj[]; nextPageToken?: string | null }>(`${ONTOLOGY}/objects/${type}/${encodeURIComponent(pk)}/links/${link}?${params}`, { signal });
};

export const linkedObjects = (type: string, pk: string, link: string, throwOnError = false) =>
	linkedObjectPage(type, pk, link)
		.then((r) => r.data)
		.catch((error) => {
			if (throwOnError) throw error;
			return [] as Obj[];
		});

export const searchObjects = (type: string, query: string, pageSize = 200) =>
	request<{ data: Obj[]; totalCount?: string }>(`${ONTOLOGY}/objects/${type}/search`, {
		method: "POST",
		body: JSON.stringify({
			pageSize,
			...(query ? { where: { type: "containsAllTermsInOrder", field: "", value: query } } : {}),
		}),
	});

let pendingParent: string | undefined;

export const saveNextInto = (parentRid?: string) => {
	pendingParent = parentRid;
};

export const takeNextSaveParent = () => {
	const parentRid = pendingParent;
	pendingParent = undefined;
	return parentRid;
};

export const saved = {
	list: (kind: string) => request<{ data: Saved[] }>(`/gotham/api/v1/${kind}`).then((r) => r.data),
	get: (kind: string, id: string) => request<Saved>(`/gotham/api/v1/${kind}/${id}`),
	create: (kind: string, body: Record<string, unknown>) => {
		const parentRid = takeNextSaveParent();
		return request<Saved>(`/gotham/api/v1/${kind}`, { method: "POST", body: JSON.stringify(parentRid ? { ...body, parentRid } : body) });
	},
	update: (kind: string, id: string, body: Record<string, unknown>) =>
		request<Saved>(`/gotham/api/v1/${kind}/${id}`, { method: "PUT", body: JSON.stringify(body) }),
	remove: (kind: string, id: string) => request<void>(`/gotham/api/v1/${kind}/${id}`, { method: "DELETE" }),
};

export const videoDetections = {
	list: (sourceId: string, start: string, end: string, attempt = 0) => {
		const query = new URLSearchParams({ sourceId, start, end, attempt: String(attempt) });
		return request<{ data: VideoDetection[] }>(`/gotham/api/v1/videodetections?${query}`).then((response) => response.data);
	},
};

export type PublicLink = { path: string; token: string; createdAt: string; publishedAt: string; expiresAt: string; views: number };
export type PublicLinkState = { allowed: boolean; canManage: boolean; link: PublicLink | null };

export type DossierActivityAuthor = { id: string; displayName: string; username: string };
export type DossierActivityReply = { id: string; body: string; authorId: string; author?: DossierActivityAuthor; createdAt: string };
export type DossierActivityThread = DossierActivityReply & { updatedAt: string; resolvedAt: string | null; resolvedBy?: string | null; replies: DossierActivityReply[] };
export type DossierActivityEvent = { id: string; threadId: string; kind: "commented" | "replied" | "resolved" | "reopened"; actorId: string; actor?: DossierActivityAuthor; createdAt: string; detail: Record<string, unknown> };
export type DossierActivity = { threads: DossierActivityThread[]; events: DossierActivityEvent[]; readAt?: string | null };

export const dossierActivity = {
	get: (id: string) => request<DossierActivity>(`/gotham/api/v1/dossiers/${encodeURIComponent(id)}/activity`),
	comment: (id: string, body: string) => request<DossierActivity>(`/gotham/api/v1/dossiers/${encodeURIComponent(id)}/activity`, { method: "POST", body: JSON.stringify({ body }) }),
	reply: (id: string, threadId: string, body: string) => request<DossierActivity>(`/gotham/api/v1/dossiers/${encodeURIComponent(id)}/activity/${encodeURIComponent(threadId)}/replies`, { method: "POST", body: JSON.stringify({ body }) }),
	resolve: (id: string, threadId: string, resolved: boolean) => request<DossierActivity>(`/gotham/api/v1/dossiers/${encodeURIComponent(id)}/activity/${encodeURIComponent(threadId)}/resolve`, { method: "PUT", body: JSON.stringify({ resolved }) }),
};

export const publicLinks = {
	get: (rid: string) => request<PublicLinkState>(`/gotham/api/public-links/${encodeURIComponent(rid)}`),
	create: (rid: string, expiresInDays: number) => request<PublicLinkState>(`/gotham/api/public-links/${encodeURIComponent(rid)}`, { method: "POST", body: JSON.stringify({ expiresInDays }) }),
	expire: (rid: string, expiresInDays: number) => request<PublicLinkState>(`/gotham/api/public-links/${encodeURIComponent(rid)}`, { method: "PATCH", body: JSON.stringify({ expiresInDays }) }),
	republish: (rid: string) => request<PublicLinkState>(`/gotham/api/public-links/${encodeURIComponent(rid)}/republish`, { method: "POST" }),
	regenerate: (rid: string) => request<PublicLinkState>(`/gotham/api/public-links/${encodeURIComponent(rid)}/regenerate`, { method: "POST" }),
	revoke: (rid: string) => request<PublicLinkState>(`/gotham/api/public-links/${encodeURIComponent(rid)}`, { method: "DELETE" }),
};

export const titleOf = (obj: Obj, type?: ObjectType) =>
	String(
		obj.__title ??
			(type?.titleProperty ? obj[type.titleProperty] : undefined) ??
			obj.name ??
			obj.title ??
			obj.city ??
			obj.__primaryKey,
	);

export const propertiesOf = (obj: Obj) => Object.entries(obj).filter(([key]) => !key.startsWith("__"));

export const pointOf = (obj: Obj): [number, number] | undefined => {
	const lat = Number(obj.lat ?? obj.latitude);
	const lon = Number(obj.lon ?? obj.longitude);
	if (Number.isNaN(lat) || Number.isNaN(lon) || obj.lat === undefined && obj.latitude === undefined) return undefined;
	return [lon, lat];
};

export const searchAll = async (query: string, throwOnError = false) => {
	const types = await objectTypes();
	const needle = query.trim().toLowerCase();
	const hits = await Promise.all(
		types.map(async (type) => {
			const { data } = await listObjects(type.apiName, 500).catch((error) => {
				if (throwOnError) throw error;
				return { data: [] as Obj[] };
			});
			return data
				.filter((obj) => !needle || propertiesOf(obj).some(([, v]) => String(v).toLowerCase().includes(needle)))
				.map((obj) => ({ obj, type }));
		}),
	);
	return hits.flat();
};

export type Person = { id: string; username: string; displayName: string; email: string; initials: string; avatar?: string | null; active?: boolean };
export type Group = { id: string; name: string; description: string; members: Person[] };
export type Me = Person & { isAdmin: boolean };
export type Prefs = { trackIds?: string[]; stars: string[]; favorites: string[]; muted: string[]; channelFavorites?: string[]; seen: Record<string, string>; emoji?: { recent?: string[]; skin?: number }; feedChannels?: Record<string, string> };

let meCache: Promise<Me> | undefined;

export const fetchMe = () => {
	meCache ??= request<Me>("/gotham/api/users/me").catch((e) => {
		meCache = undefined;
		throw e;
	});
	return meCache;
};

export const searchPeople = (query: string, limit = 8) =>
	request<{ data: Person[] }>(`/gotham/api/users?q=${encodeURIComponent(query)}&limit=${limit}`).then((r) => r.data);

export const searchGroups = (query: string, limit = 5) =>
	request<{ data: Group[] }>(`/gotham/api/groups?q=${encodeURIComponent(query)}&limit=${limit}`).then((r) => r.data);

const people = new Map<string, Person | null>();
const listeners = new Set<() => void>();
let queued = new Set<string>();
let flushing: Promise<void> | undefined;

export const knownPerson = (key: string) => people.get(key) ?? undefined;

export const rememberPeople = (list: Person[]) => {
	for (const p of list) people.set(p.id, p);
	for (const listen of listeners) listen();
};

export const onPeople = (listen: () => void) => {
	listeners.add(listen);
	return () => {
		listeners.delete(listen);
	};
};

const resolving = new Map<string, Promise<void>>();

export const resolvePeople = (keys: string[]) => {
	const waits = new Set<Promise<void>>();
	for (const key of keys) {
		if (!key) continue;
		const running = resolving.get(key);
		if (running) waits.add(running);
		else if (!people.has(key)) queued.add(key);
	}
	if (queued.size) {
		flushing ??= Promise.resolve().then(async () => {
			const batch = [...queued];
			queued = new Set();
			flushing = undefined;
			for (const key of batch) people.set(key, null);
			const { data } = await request<{ data: Record<string, Person> }>("/gotham/api/users/resolve", { method: "POST", body: JSON.stringify({ keys: batch }) }).catch(() => ({ data: {} as Record<string, Person> }));
			for (const [key, p] of Object.entries(data)) people.set(key, p);
			for (const key of batch) resolving.delete(key);
			for (const listen of listeners) listen();
		});
		for (const key of queued) resolving.set(key, flushing);
		waits.add(flushing);
	}
	return waits.size ? Promise.all(waits).then(() => undefined) : Promise.resolve();
};

let prefsCache: Promise<Prefs> | undefined;

export const prefs = {
	get: () => {
		if (prefsCache) return prefsCache;
		const next = request<Prefs>("/gotham/api/users/me/prefs").catch(() => {
			if (prefsCache === next) prefsCache = undefined;
			return { stars: [], favorites: [], muted: [], seen: {} };
		});
		prefsCache = next;
		return next;
	},
	update: (patch: Partial<Prefs>) => {
		const next = request<Prefs>("/gotham/api/users/me/prefs", { method: "PUT", body: JSON.stringify(patch) }).catch((error) => {
			if (prefsCache === next) prefsCache = undefined;
			throw error;
		});
		prefsCache = next;
		return next;
	},
};

export const presence = {
	ping: (room: string) => request<{ data: Person[] }>("/gotham/api/presence", { method: "POST", body: JSON.stringify({ room }) }).then((r) => r.data),
};

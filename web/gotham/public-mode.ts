import { type Obj, type ObjectType, type Person, rememberPeople, type Saved } from "./api";

export type PublicSnapshot = {
	version: number;
	token: string;
	kind: string;
	app: string;
	param: string;
	title: string;
	label: string;
	publishedAt: string;
	item: Saved | null;
	ontology: { types: ObjectType[]; objects: Obj[] };
	responses?: Record<string, unknown>;
	people?: Person[];
};

const root = typeof document === "undefined" ? undefined : document.getElementById("root");

export const publicToken = root?.dataset.publicToken ?? "";
export const readOnly = Boolean(publicToken);
export const publicPreview = root?.dataset.preview === "1";
export const assetBase = readOnly ? "/s/assets" : "/gotham/assets";
export const signInHref = `/login?return=${encodeURIComponent(`/s/${publicToken}`)}`;

let snapshot: PublicSnapshot | undefined;

export const publicSnapshot = () => snapshot;

const ONTOLOGY = "/api/v2/ontologies/fossantir";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const missing = () => reply({ errorCode: "NOT_FOUND", errorName: "Public:NotInSnapshot" }, 404);

export const snapshotResponse = (data: PublicSnapshot, method: string, path: string) => {
	if (method !== "GET" && !(method === "POST" && path.endsWith("/search"))) return reply({ errorCode: "PERMISSION_DENIED", errorName: "Public:ReadOnly" }, 403);
	if (method === "GET" && data.responses && Object.hasOwn(data.responses, path)) return reply(data.responses[path]);
	const { types, objects } = data.ontology;
	const saved = path.match(/^\/gotham\/api\/v1\/([a-z]+)(?:\/([^/]+))?$/);
	if (saved) {
		const [, kind, id] = saved;
		const own = kind === data.kind && data.item ? data.item : undefined;
		if (!id) return reply({ data: own ? [own] : [] });
		return own && decodeURIComponent(id) === own.id ? reply(own) : missing();
	}
	if (path === `${ONTOLOGY}/objectTypes`) return reply({ data: types });
	if (/^\/api\/v2\/ontologies\/fossantir\/objectTypes\/[^/]+\/outgoingLinkTypes$/.test(path)) return reply({ data: [] });
	const typePath = path.match(/^\/api\/v2\/ontologies\/fossantir\/objectTypes\/([^/]+)$/);
	if (typePath) {
		const type = types.find((t) => t.apiName === decodeURIComponent(typePath[1]));
		return type ? reply(type) : missing();
	}
	const objectPath = path.match(/^\/api\/v2\/ontologies\/fossantir\/objects\/([^/]+)(?:\/([^/]+))?(?:\/links\/[^/]+)?$/);
	if (objectPath) {
		const type = decodeURIComponent(objectPath[1]);
		const pk = objectPath[2] ? decodeURIComponent(objectPath[2]) : undefined;
		const ofType = objects.filter((o) => o.__apiName === type);
		if (path.includes("/links/")) return reply({ data: [] });
		if (pk === "search" || pk === undefined) return reply({ data: ofType, totalCount: String(ofType.length) });
		const found = ofType.find((o) => String(o.__primaryKey) === pk);
		return found ? reply(found) : missing();
	}
	if (path === "/gotham/api/users/me/prefs") return reply({});
	return missing();
};

const installShim = (data: PublicSnapshot) => {
	const network = window.fetch.bind(window);
	window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		const url = new URL(request.url, location.href);
		if (url.origin !== location.origin) return request.method === "GET" ? network(input, init) : missing();
		if (url.pathname.startsWith("/s/assets/")) return network(input, init);
		return snapshotResponse(data, request.method, url.pathname);
	};
	const refuse = (() => {
		throw new Error("live connections are off on public links");
	}) as unknown as typeof WebSocket;
	window.WebSocket = refuse;
	window.EventSource = refuse as unknown as typeof EventSource;
	navigator.sendBeacon = () => false;
};

export const bootPublic = async () => {
	const response = await fetch(`/s/${publicToken}/data`, { credentials: "omit" });
	if (!response.ok) throw new Error(`${response.status}`);
	const data = (await response.json()) as PublicSnapshot;
	snapshot = data;
	rememberPeople(data.people ?? []);
	installShim(data);
	if (data.item) history.replaceState(null, "", `/s/${publicToken}?${new URLSearchParams({ [data.param]: data.item.id })}`);
	return data;
};

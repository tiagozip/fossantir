import { migrate, pg } from "../db";
import { dispatch, json } from "../router";
import { isTrashed } from "../services/compass";
import { authorize, READ, WRITE } from "./access";
import { publicOrigin } from "./auth";
import { type CurrentUser, userContext } from "./current-user";
import { type DossierBlock, type DossierSpan, upgradeDossier } from "./gotham-dossier";
import { type FileKind, fileKinds, isFileKind } from "./gotham-kinds";
import { productTraits } from "./product-flavor";
import { publicLinksEnabled } from "./public-link-settings";
import { consumeRateLimit, rateLimitResponse } from "./rate-limit";
import { byRid } from "./store";

type Entry = Record<string, unknown>;
type ObjectCard = { ref: string; type: string; title: string; properties: [string, string][] };
type SlideView = { title: string; body: string; object?: ObjectCard; missing?: boolean };
type Raw = Record<string, unknown>;
type Ontology = { types: Raw[]; objects: Raw[] };
type GraphView = { nodes: { id: string; title: string; type: string; x: number; y: number; color?: string }[]; edges: { from: string; to: string; label: string }[]; notes: { x: number; y: number; text: string }[] };

export type Snapshot = {
	version: 1 | 2;
	kind: FileKind;
	label: string;
	title: string;
	description: string;
	dossier?: { blocks: DossierBlock[]; objects: ObjectCard[] };
	deck?: { slides: SlideView[] };
	graph?: GraphView;
	fields?: [string, string][];
	item?: Entry;
	ontology?: Ontology;
	responses?: Record<string, unknown>;
	people?: Entry[];
};

type LinkRow = { rid: string; kind: string; token: string; snapshot: Snapshot; image: Uint8Array | null; created_by: string; created_at: Date; published_by: string; published_at: Date; expires_at: Date };

const ONTOLOGY = "/api/v2/ontologies/fossantir";
const MAX_OBJECTS = 500;
const MAX_MAP_OBJECTS = 5000;
const MAX_PROPERTIES = 40;
const DEFAULT_DAYS = 30;
const MAX_DAYS = 365;
const IMAGE_WIDTH = 1200;
const IMAGE_HEIGHT = 630;
const unshareable = new Set<FileKind>(["sources"]);
const PUBLIC_ID = "shared";

export const shareableKind = (kind: string): kind is FileKind => isFileKind(kind) && !unshareable.has(kind);

const error = (status: number, errorCode: string, errorName: string, parameters: Entry = {}) => json({ errorCode, errorName, parameters }, status);
const notFoundText = () => new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

const newToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
const tokenShape = /^[A-Za-z0-9_-]{43}$/;

const text = (value: unknown, max = 2000) => (typeof value === "string" ? value.slice(0, max) : typeof value === "number" || typeof value === "boolean" ? String(value) : "");
const cleanColor = (value: unknown) => (typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value) ? value : undefined);
const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

const internalGet = async (me: CurrentUser, path: string) => {
	const url = new URL(`http://fossantir.internal${path}`);
	const response = await userContext.run(me, () => dispatch(new Request(url), url, url.pathname)).catch(() => undefined);
	if (!response?.ok) return undefined;
	return (await response.json().catch(() => undefined)) as Entry | undefined;
};

const internalPost = async (me: CurrentUser, path: string, body: unknown) => {
	const url = new URL(`http://fossantir.internal${path}`);
	const request = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const response = await userContext.run(me, () => dispatch(request, url, url.pathname)).catch(() => undefined);
	if (!response?.ok) return undefined;
	return (await response.json().catch(() => undefined)) as Entry | undefined;
};

const cleanObject = (obj: Entry) => Object.fromEntries(Object.entries(obj).filter(([key]) => !key.startsWith("__") || ["__apiName", "__primaryKey", "__title"].includes(key)));

const cardOf = (obj: Entry, type: string, pk: string): ObjectCard => {
	const properties = Object.entries(obj)
		.filter(([key, value]) => !key.startsWith("__") && value !== null && typeof value !== "object")
		.slice(0, MAX_PROPERTIES)
		.map(([key, value]): [string, string] => [key, text(value, 500)]);
	const title = text(obj.__title ?? obj.name ?? obj.title ?? obj.__primaryKey ?? pk, 300) || pk;
	return { ref: `${type}/${pk}`, type, title, properties };
};

const resolver = (me: CurrentUser, max = MAX_OBJECTS) => {
	const objects = new Map<string, Entry>();
	const misses = new Set<string>();
	const keep = (obj: Entry, type: string) => {
		const pk = text(obj.__primaryKey, 500);
		const ref = `${type}/${pk}`;
		if (pk && !objects.has(ref) && objects.size < max) objects.set(ref, { __apiName: type, ...cleanObject(obj) });
		return ref;
	};
	const one = async (type: string, pk: string): Promise<ObjectCard | undefined> => {
		if (!type || !pk) return undefined;
		const ref = `${type}/${pk}`;
		const known = objects.get(ref);
		if (known) return cardOf(known, type, pk);
		if (misses.has(ref) || objects.size >= max) return undefined;
		const obj = await internalGet(me, `${ONTOLOGY}/objects/${encodeURIComponent(type)}/${encodeURIComponent(pk)}`);
		if (!obj || typeof obj !== "object") {
			misses.add(ref);
			return undefined;
		}
		keep(obj, type);
		return cardOf(obj, type, pk);
	};
	const fetchAll = async (type: string, limit = max) => {
		const out: Entry[] = [];
		let token = "";
		while (type && out.length < limit) {
			const page = await internalGet(me, `${ONTOLOGY}/objects/${encodeURIComponent(type)}?pageSize=${Math.min(limit - out.length, 500)}${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
			out.push(...(Array.isArray(page?.data) ? (page.data as Entry[]) : []).filter((obj) => obj && typeof obj === "object"));
			const next = text(page?.nextPageToken, 500);
			if (!next || next === token) break;
			token = next;
		}
		return out.slice(0, limit);
	};
	const keepAll = (type: string, data: Entry[]) => data.map((obj) => keep(obj, type));
	const list = async (type: string, limit = max) => keepAll(type, await fetchAll(type, limit));
	const room = () => max - objects.size;
	const ontology = async (extraTypes: string[] = []): Promise<Ontology> => {
		const page = await internalGet(me, `${ONTOLOGY}/objectTypes?pageSize=500`);
		const wanted = new Set([...extraTypes, ...[...objects.values()].map((o) => String(o.__apiName))]);
		const types = (Array.isArray(page?.data) ? (page.data as Entry[]) : []).filter((t) => wanted.has(String(t.apiName)));
		return { types, objects: [...objects.values()] };
	};
	return { one, list, fetchAll, keepAll, room, ontology };
};

type Resolver = ReturnType<typeof resolver>;

const resolveRefs = async (r: Resolver, refs: string[]) => {
	const out = new Map<string, ObjectCard>();
	for (const ref of [...new Set(refs)].slice(0, MAX_OBJECTS)) {
		const slash = ref.indexOf("/");
		if (slash < 1) continue;
		const card = await r.one(ref.slice(0, slash), ref.slice(slash + 1));
		if (card) out.set(ref, card);
	}
	return out;
};

const firstText = (blocks: DossierBlock[]) =>
	blocks
		.map((b) => b.spans.map((s) => ("object" in s ? s.label : s.text)).join(""))
		.find((line) => line.trim()) ?? "";

const secretKey = /(token|secret|password|passphrase|credential|apikey|api_key|key$)/i;

const cleanDeep = (value: unknown, depth = 0): unknown => {
	if (depth > 8) return undefined;
	if (Array.isArray(value)) return value.slice(0, 2000).map((v) => cleanDeep(v, depth + 1));
	if (value && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value as Entry)
				.filter(([key]) => !secretKey.test(key) && !["createdBy", "updatedBy", "by", "parentRid", "owner"].includes(key))
				.map(([key, v]) => [key, cleanDeep(v, depth + 1)]),
		);
	return typeof value === "string" ? value.slice(0, 20_000) : value;
};

const dossierSnapshot = async (r: Resolver, data: Entry) => {
	const upgraded = upgradeDossier(data);
	const blocks = (Array.isArray(upgraded.content) ? upgraded.content : []) as DossierBlock[];
	const spanRefs = blocks.flatMap((b) => b.spans.flatMap((s) => ("object" in s ? [s.object] : [])));
	const listed = Array.isArray(upgraded.objects) ? (upgraded.objects as unknown[]).map(String) : [];
	const resolved = await resolveRefs(r, [...listed, ...spanRefs]);
	const cleanBlocks = blocks.map((b) => ({
		type: b.type,
		spans: b.spans.map((s): DossierSpan => ("object" in s ? (resolved.has(s.object) ? { object: s.object, label: s.label } : { text: s.label }) : s)),
	}));
	return { blocks: cleanBlocks, objects: [...resolved.values()], refs: listed.filter((ref) => resolved.has(ref)) };
};

const deckSnapshot = async (r: Resolver, data: Entry) => {
	const raw = Array.isArray(data.slides) ? (data.slides as Entry[]) : [];
	const slides: SlideView[] = [];
	const items: Entry[] = [];
	for (const [index, slide] of raw.slice(0, 200).entries()) {
		const object = slide.object as Entry | undefined;
		const base = { title: text(slide.title, 300), body: text(slide.body, 5000) };
		const item = { id: text(slide.id, 100) || `slide-${index}`, kind: object ? "object" : "text", ...base, ...(slide.template ? { template: cleanDeep(slide.template) } : {}) };
		if (!object) {
			slides.push(base);
			items.push(item);
			continue;
		}
		const type = text(object.type, 200);
		const pk = text(object.pk, 500);
		const card = await r.one(type, pk);
		slides.push(card ? { ...base, object: card } : { ...base, missing: true });
		items.push({ ...item, object: card ? { type, pk, title: card.title, props: card.properties } : { type: "", pk: "", title: "Object unavailable", props: [] } });
	}
	return { slides, items };
};

const graphSnapshot = async (r: Resolver, data: Entry) => {
	const raw = (Array.isArray(data.nodes) ? (data.nodes as Entry[]) : []).slice(0, MAX_OBJECTS);
	const nodes: GraphView["nodes"] = [];
	const stored: Entry[] = [];
	for (const node of raw) {
		const type = text(node.type, 200);
		const pk = text(node.pk, 500);
		const card = await r.one(type, pk);
		if (!card) continue;
		const label = text(node.label, 300);
		const color = cleanColor(node.color);
		nodes.push({ id: `${type}:${pk}`, title: label || card.title, type, x: finite(node.x), y: finite(node.y), color });
		stored.push({ type, pk, x: finite(node.x), y: finite(node.y), ...(color ? { color } : {}), ...(typeof node.size === "number" ? { size: finite(node.size) } : {}), ...(label ? { label } : {}) });
	}
	const ids = new Set(nodes.map((n) => n.id));
	const rawEdges = (Array.isArray(data.edges) ? (data.edges as Entry[]) : []).filter((e) => ids.has(text(e.from)) && ids.has(text(e.to))).slice(0, 2000);
	const edges = rawEdges.map((e) => ({ from: text(e.from), to: text(e.to), label: text(e.label, 200) }));
	const rawNotes = (Array.isArray(data.notes) ? (data.notes as Entry[]) : []).slice(0, 100);
	const notes = rawNotes.map((n) => ({ x: finite(n.x), y: finite(n.y), text: text(n.text, 1000) }));
	const item = {
		nodes: stored,
		edges: rawEdges.map((e, i) => ({ ...(cleanDeep(e) as Entry), id: text(e.id, 100) || `edge-${i}`, from: text(e.from), to: text(e.to), label: text(e.label, 200) })),
		notes: rawNotes.map((n, i) => ({ id: text(n.id, 100) || `note-${i}`, x: finite(n.x), y: finite(n.y), text: text(n.text, 1000) })),
	};
	return { view: { nodes, edges, notes } as GraphView, item };
};

const boardItem = async (r: Resolver, data: Entry) => {
	const cards: Entry[] = [];
	for (const card of (Array.isArray(data.cards) ? (data.cards as Entry[]) : []).slice(0, MAX_OBJECTS)) {
		const type = text(card.type, 200);
		const pk = text(card.pk, 500);
		const resolved = await r.one(type, pk);
		if (!resolved) continue;
		cards.push({ ...(cleanDeep(card) as Entry), type, pk, title: resolved.title, assignee: "" });
	}
	const ids = new Set(cards.map((c) => text(c.id)));
	const order = Array.isArray(data.cardOrder) ? (data.cardOrder as unknown[]).map(String).filter((id) => ids.has(id)) : undefined;
	return { cards, ...(order ? { cardOrder: order } : {}) };
};

const geoSchema = (type: Entry) => Object.values((type.properties ?? {}) as Record<string, { dataType?: { type?: string } }>).some((p) => ["geopoint", "geoshape", "geohash"].includes(p?.dataType?.type?.toLowerCase() ?? ""));
const hasNumber = (value: unknown) => value !== undefined && value !== null && value !== "" && Number.isFinite(Number(value));
const placed = (obj: Entry) => (hasNumber(obj.lat ?? obj.latitude) && hasNumber(obj.lon ?? obj.longitude)) || (obj.geometry !== undefined && obj.geometry !== null && obj.geometry !== "");

const mapItem = async (r: Resolver, me: CurrentUser, data: Entry) => {
	const page = await internalGet(me, `${ONTOLOGY}/objectTypes?pageSize=500`);
	const states = Array.isArray(data.layers) ? (data.layers as Entry[]).filter((layer) => layer && layer.type !== "$dropped") : undefined;
	const hidden = new Set(["$dropped", ...(states ?? []).filter((s) => s.visible === false).map((s) => text(s.type))]);
	const all = (Array.isArray(page?.data) ? (page.data as Entry[]) : []).filter((t) => !hidden.has(text(t.apiName)));
	const ordered = [...all.filter(geoSchema), ...all.filter((t) => !geoSchema(t))];
	const types: string[] = [];
	for (const type of ordered) {
		const name = text(type.apiName);
		if (r.room() <= 0) break;
		const objects = await r.fetchAll(name, r.room());
		if (!geoSchema(type) && name !== "flights" && !objects.some(placed)) continue;
		r.keepAll(name, objects);
		types.push(name);
	}
	const keep = ["view", "basemap", "layers", "annotations", "filters", "query"];
	return { item: Object.fromEntries(keep.filter((k) => k in data).map((k) => [k, cleanDeep(k === "layers" ? states ?? data[k] : data[k])])), types };
};

const mapDroppedLayer = (raw: unknown, ontology: Ontology) => {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const layer = raw as Entry;
	if (layer.visible !== true || typeof layer.name !== "string" || !layer.name.trim() || !Array.isArray(layer.members)) return undefined;
	const ref = (type: string, pk: string) => JSON.stringify([type, pk]);
	const allowed = new Set(ontology.objects.map((obj) => ref(String(obj.__apiName), String(obj.__primaryKey))));
	const members: { type: string; pk: string }[] = [];
	for (const member of layer.members.slice(0, MAX_MAP_OBJECTS)) {
		if (!member || typeof member.type !== "string" || !member.type || typeof member.pk !== "string" || !member.pk) continue;
		const { type, pk } = member;
		if (allowed.delete(ref(type, pk))) members.push({ type, pk });
	}
	if (!members.length) return undefined;
	return { name: layer.name.trim().slice(0, 300), visible: true, members };
};

const MAX_LINK_CALLS = 300;

const people = async (me: CurrentUser, keys: string[]) => {
	const wanted = [...new Set(keys.filter(Boolean))].slice(0, 200);
	const found = wanted.length ? (((await internalPost(me, "/gotham/api/users/resolve", { keys: wanted }))?.data ?? {}) as Record<string, Entry>) : {};
	const alias = new Map(wanted.map((key, i) => [key, `person-${i + 1}`]));
	const list = wanted.map((key) => {
		const name = text(found[key]?.displayName, 200) || "Someone";
		return { id: alias.get(key), username: "", email: "", displayName: name, initials: text(found[key]?.initials, 4) || name.slice(0, 1).toUpperCase() };
	});
	return { list, as: (key: unknown) => alias.get(text(key)) ?? "" };
};

const roomSnapshot = async (r: Resolver, me: CurrentUser, data: Entry) => {
	const objects: Entry[] = [];
	for (const m of (Array.isArray(data.objects) ? (data.objects as Entry[]) : []).slice(0, MAX_OBJECTS)) {
		const card = await r.one(text(m.type, 200), text(m.pk, 500));
		if (card) objects.push({ type: text(m.type, 200), pk: text(m.pk, 500), title: card.title });
	}
	const log = (Array.isArray(data.log) ? (data.log as Entry[]) : []).slice(0, 2000);
	const tasks = (Array.isArray(data.tasks) ? (data.tasks as Entry[]) : []).slice(0, 2000);
	const members = Array.isArray(data.members) ? (data.members as unknown[]).map(String) : [];
	const who = await people(me, [...log.map((l) => text(l.author)), ...tasks.map((t) => text(t.owner)), ...members]);
	const item = {
		status: text(data.status, 40) || "active",
		objects,
		tasks: tasks.map((t) => ({ ...(cleanDeep(t) as Entry), owner: who.as(t.owner) })),
		log: log.map((l) => ({ ...(cleanDeep(l) as Entry), author: who.as(l.author) })),
		members: members.map(who.as).filter(Boolean),
	};
	return { item, people: who.list };
};

const explorationSnapshot = async (r: Resolver, me: CurrentUser, data: Entry) => {
	const responses: Record<string, unknown> = {};
	const links = async (type: string) => {
		const path = `${ONTOLOGY}/objectTypes/${encodeURIComponent(type)}/outgoingLinkTypes`;
		responses[path] ??= (await internalGet(me, path)) ?? { data: [] };
		return ((responses[path] as { data?: Entry[] }).data ?? []) as Entry[];
	};
	let type = text(data.objectType, 200);
	let refs = type ? await r.list(type, 1000) : [];
	let calls = 0;
	for (const step of (Array.isArray(data.path) ? (data.path as Entry[]) : []).slice(0, 8)) {
		if (step.kind !== "link" || !type) continue;
		const def = (await links(type)).find((l) => text(l.apiName) === text(step.link));
		if (!def) break;
		const target = text(def.objectTypeApiName, 200);
		const targets = await r.list(target, 1000);
		const back = (await links(target)).some((l) => text(l.objectTypeApiName) === type && l.foreignKeyPropertyApiName);
		if (!def.foreignKeyPropertyApiName && !back)
			for (const ref of refs) {
				if (calls++ >= MAX_LINK_CALLS) break;
				const pk = ref.slice(type.length + 1);
				const linked = `${ONTOLOGY}/objects/${encodeURIComponent(type)}/${encodeURIComponent(pk)}/links/${encodeURIComponent(text(def.apiName))}`;
				const page = await internalGet(me, `${linked}?pageSize=200`);
				const found = (Array.isArray(page?.data) ? (page.data as Entry[]) : []).filter((o) => o && typeof o === "object");
				r.keepAll(target, found);
				responses[linked] = { data: found.map((o) => ({ __apiName: target, ...cleanObject(o) })) };
			}
		type = target;
		refs = targets;
	}
	return { responses };
};

const hiddenField = /(^id$|rid$|^parent|^created|^updated|token|secret|password|key$)/i;

const genericFields = (kind: FileKind, data: Entry): [string, string][] =>
	Object.entries(data)
		.filter(([key, value]) => key !== fileKinds[kind].field && !(kind === "maps" && key === "droppedLayer") && !hiddenField.test(key) && (typeof value === "string" || typeof value === "number") && text(value).trim())
		.slice(0, 20)
		.map(([key, value]) => [key, text(value)]);

export const buildSnapshot = async (me: CurrentUser, kind: FileKind, data: Entry): Promise<Snapshot> => {
	const { label, untitled, field } = fileKinds[kind];
	const title = text(data[field], 300).trim() || untitled;
	const r = resolver(me, ["maps", "shipments", "explorations"].includes(kind) ? MAX_MAP_OBJECTS : MAX_OBJECTS);
	const base = { version: 2 as const, kind, label, title };
	const now = new Date().toISOString();
	const item = (rest: Entry) => ({ id: PUBLIC_ID, createdAt: now, updatedAt: now, [field]: title, ...rest });
	if (kind === "dossiers") {
		const { refs, ...dossier } = await dossierSnapshot(r, data);
		return { ...base, description: firstText(dossier.blocks).slice(0, 200) || `${label} with ${dossier.objects.length} objects`, dossier, item: item({ content: dossier.blocks, objects: refs }), ontology: await r.ontology() };
	}
	if (kind === "decks") {
		const { slides, items } = await deckSnapshot(r, data);
		const first = slides.find((s) => s.body.trim())?.body.trim() ?? "";
		return { ...base, description: first.slice(0, 200) || `${slides.length} slide${slides.length === 1 ? "" : "s"}`, deck: { slides }, item: item({ slides: items }), ontology: await r.ontology() };
	}
	if (kind === "graphs") {
		const { view: graph, item: stored } = await graphSnapshot(r, data);
		return { ...base, description: `${graph.nodes.length} object${graph.nodes.length === 1 ? "" : "s"}, ${graph.edges.length} link${graph.edges.length === 1 ? "" : "s"}`, graph, item: item(stored), ontology: await r.ontology() };
	}
	const fields = genericFields(kind, data);
	const description = text(data.description ?? data.notes ?? data.body, 200).trim() || label;
	if (kind === "boards") return { ...base, description, fields, item: item(await boardItem(r, data)), ontology: await r.ontology() };
	if (kind === "sheets") {
		const objectType = text(data.objectType, 200);
		await r.list(objectType);
		const keep = ["statuses", "hiddenColumns", "columnOrder"];
		return { ...base, description, fields, item: item({ objectType, ...Object.fromEntries(keep.filter((k) => k in data).map((k) => [k, cleanDeep(data[k])])) }), ontology: await r.ontology([objectType]) };
	}
	if (kind === "maps") {
		const map = await mapItem(r, me, data);
		const ontology = await r.ontology(map.types);
		const droppedLayer = mapDroppedLayer(data.droppedLayer, ontology);
		return { ...base, description, fields, item: item({ ...map.item, ...(droppedLayer ? { droppedLayer } : {}), live: [] }), ontology };
	}
	const rest = cleanDeep(Object.fromEntries(Object.entries(data).filter(([key]) => !hiddenField.test(key)))) as Entry;
	if (kind === "rooms") {
		const room = await roomSnapshot(r, me, data);
		return { ...base, description, fields, item: item({ ...rest, ...room.item }), people: room.people, ontology: await r.ontology() };
	}
	if (kind === "explorations") {
		const exploration = await explorationSnapshot(r, me, data);
		return { ...base, description, fields, item: item(rest), responses: exploration.responses, ontology: await r.ontology([text(data.objectType, 200)]) };
	}
	if (kind === "simulations") return { ...base, description, fields, item: item(rest), responses: { "/gotham/api/satellites": (await internalGet(me, "/gotham/api/satellites")) ?? null }, ontology: { types: [], objects: [] } };
	const lists: Partial<Record<FileKind, [string, number][]>> = {
		shipments: [["stores", MAX_MAP_OBJECTS], ["products", MAX_MAP_OBJECTS], ["orders", MAX_MAP_OBJECTS]],
		detections: [["tracked_assets", 24], ["airports", 500], ["stores", 500]],
		clips: [["airports", 500], ["tracked_assets", 40]],
	};
	for (const [type, limit] of lists[kind] ?? []) await r.list(type, Math.min(limit, r.room()));
	if (kind === "documents") {
		const source = text(data.source, 800);
		const slash = source.indexOf("/");
		if (slash > 0) await r.one(source.slice(0, slash), source.slice(slash + 1));
	}
	return { ...base, description, fields, item: item(rest), ontology: await r.ontology((lists[kind] ?? []).map(([type]) => type)) };
};

const esc = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const renderSpan = (span: DossierSpan) => {
	if ("object" in span) return `<span class="pl-chip">${esc(span.label)}</span>`;
	let out = esc(span.text);
	if (span.bold) out = `<strong>${out}</strong>`;
	if (span.italic) out = `<em>${out}</em>`;
	if (span.underline) out = `<u>${out}</u>`;
	if (span.strike) out = `<s>${out}</s>`;
	if (span.href) out = `<a href="${esc(span.href)}" rel="noopener noreferrer nofollow">${out}</a>`;
	const style = [span.color ? `color:${span.color}` : "", span.highlight ? `background:${span.highlight}` : ""].filter(Boolean).join(";");
	return style ? `<span style="${style}">${out}</span>` : out;
};

const renderBlocks = (blocks: DossierBlock[]) => {
	const out: string[] = [];
	let list: "ul" | "ol" | undefined;
	for (const block of blocks) {
		const inner = block.spans.map(renderSpan).join("");
		const listType = block.type === "ul" || block.type === "ol" ? block.type : undefined;
		if (list && list !== listType) {
			out.push(`</${list}>`);
			list = undefined;
		}
		if (listType) {
			if (!list) out.push(`<${listType}>`);
			list = listType;
			out.push(`<li>${inner}</li>`);
			continue;
		}
		out.push(`<${block.type}>${inner}</${block.type}>`);
	}
	if (list) out.push(`</${list}>`);
	return out.join("");
};

const renderCard = (card: ObjectCard) =>
	`<section class="pl-card"><h3>${esc(card.title)}</h3><p class="pl-muted">${esc(card.type)}</p>${card.properties.length ? `<dl>${card.properties.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""}</section>`;

const renderGraph = (graph: GraphView) => {
	if (!graph.nodes.length) return `<p class="pl-muted">This graph has no objects.</p>`;
	const xs = [...graph.nodes.map((n) => n.x), ...graph.notes.map((n) => n.x)];
	const ys = [...graph.nodes.map((n) => n.y), ...graph.notes.map((n) => n.y)];
	const pad = 80;
	const minX = Math.min(...xs) - pad;
	const minY = Math.min(...ys) - pad;
	const width = Math.max(...xs) - minX + pad;
	const height = Math.max(...ys) - minY + pad;
	const at = new Map(graph.nodes.map((n) => [n.id, n]));
	const edges = graph.edges
		.map((e) => {
			const a = at.get(e.from);
			const b = at.get(e.to);
			if (!a || !b) return "";
			return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="pl-edge"><title>${esc(e.label)}</title></line>`;
		})
		.join("");
	const nodes = graph.nodes
		.map((n) => `<g><circle cx="${n.x}" cy="${n.y}" r="14" fill="${n.color ?? "#4c90f0"}"><title>${esc(n.type)}</title></circle><text x="${n.x}" y="${n.y + 32}" text-anchor="middle">${esc(n.title)}</text></g>`)
		.join("");
	const notes = graph.notes.map((n) => `<text x="${n.x}" y="${n.y}" class="pl-note">${esc(n.text)}</text>`).join("");
	return `<svg class="pl-graph" viewBox="${minX} ${minY} ${width} ${height}" role="img" aria-label="Graph">${edges}${nodes}${notes}</svg>`;
};

const renderBody = (snapshot: Snapshot) => {
	if (snapshot.dossier) return `<article class="pl-doc">${renderBlocks(snapshot.dossier.blocks)}</article>${snapshot.dossier.objects.length ? `<h2 class="pl-section">Objects</h2><div class="pl-cards">${snapshot.dossier.objects.map(renderCard).join("")}</div>` : ""}`;
	if (snapshot.deck)
		return snapshot.deck.slides
			.map((s, i) => `<section class="pl-slide" aria-label="Slide ${i + 1}"><span class="pl-muted">${i + 1}</span><h2>${esc(s.title)}</h2>${s.body ? `<p>${esc(s.body).replaceAll("\n", "<br>")}</p>` : ""}${s.object ? renderCard(s.object) : ""}${s.missing ? `<p class="pl-muted">Object unavailable</p>` : ""}</section>`)
			.join("");
	if (snapshot.graph) return renderGraph(snapshot.graph);
	return snapshot.fields?.length ? `<dl class="pl-fields">${snapshot.fields.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : "";
};

const STYLE = `:root{--bg:#1c2127;--panel:#252a31;--line:#383e47;--text:#f6f7f9;--muted:#abb3bf;--accent:#4c90f0;--chip:#2d72d2}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
.pl-bar{display:flex;align-items:center;gap:12px;height:48px;padding:0 16px;background:var(--panel);border-bottom:1px solid var(--line)}
.pl-bar .pl-site{font-weight:600}
.pl-bar .pl-spacer{flex:1}
.bp6-button{display:inline-flex;align-items:center;min-height:30px;padding:5px 12px;border-radius:2px;background:var(--chip);color:#fff;text-decoration:none;font-weight:500}
.bp6-button:hover{background:#215db0}
main{max-width:960px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:24px;margin:0 0 4px}
.pl-muted{color:var(--muted)}
.pl-doc h1,.pl-doc h2,.pl-doc h3{margin:20px 0 8px}
.pl-doc a{color:var(--accent)}
.pl-chip{display:inline-block;padding:0 6px;border-radius:2px;background:rgba(45,114,210,.25);color:#8abbff}
.pl-section{font-size:16px;margin:32px 0 12px}
.pl-cards{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.pl-card{background:var(--panel);border:1px solid var(--line);border-radius:4px;padding:12px 16px}
.pl-card h3{margin:0;font-size:15px}
.pl-card p{margin:0 0 8px}
dl{display:grid;grid-template-columns:minmax(80px,max-content) 1fr;gap:4px 12px;margin:0}
dt{color:var(--muted)}
dd{margin:0;overflow-wrap:anywhere}
.pl-slide{background:var(--panel);border:1px solid var(--line);border-radius:4px;padding:24px;margin:0 0 16px}
.pl-slide h2{margin:4px 0 12px}
.pl-graph{width:100%;height:auto;max-height:70vh;background:var(--panel);border:1px solid var(--line);border-radius:4px}
.pl-graph text{fill:var(--text);font-size:13px}
.pl-graph .pl-note{fill:var(--muted)}
.pl-edge{stroke:#738091;stroke-width:1.5}
footer{max-width:960px;margin:0 auto;padding:0 16px 32px;color:var(--muted);font-size:12px}`;

const FONTS = [
	[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
	[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
	[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
]
	.map(([weight, sha]) => `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};font-display:swap;src:url(/s/assets/fonts/${sha}.woff2) format("woff2")}`)
	.join("");

export const publicFontHashes = new Set(FONTS.match(/[0-9a-f]{64}/g) ?? []);

const siteName = () => productTraits().title;

const pageHtml = (snapshot: Snapshot, token: string, origin: string, publishedAt: Date, image = true) => {
	const href = `${origin}/s/${token}`;
	const imageUrl = `${origin}/s/${token}/image`;
	const oembed = `${origin}/oembed?url=${encodeURIComponent(href)}&format=json`;
	const title = esc(snapshot.title);
	const description = esc(snapshot.description);
	const meta = [
		`<meta name="description" content="${description}">`,
		`<meta name="robots" content="noindex">`,
		`<meta property="og:type" content="article">`,
		`<meta property="og:title" content="${title}">`,
		`<meta property="og:description" content="${description}">`,
		`<meta property="og:site_name" content="${esc(siteName())}">`,
		`<meta property="og:url" content="${esc(href)}">`,
		...(image ? [`<meta property="og:image" content="${esc(imageUrl)}">`, `<meta property="og:image:width" content="${IMAGE_WIDTH}">`, `<meta property="og:image:height" content="${IMAGE_HEIGHT}">`, `<meta property="og:image:alt" content="${esc(`${snapshot.label}: ${snapshot.title}`)}">`] : []),
		`<meta name="twitter:card" content="summary_large_image">`,
		`<meta name="twitter:title" content="${title}">`,
		`<meta name="twitter:description" content="${description}">`,
		...(image ? [`<meta name="twitter:image" content="${esc(imageUrl)}">`] : []),
		`<link rel="alternate" type="application/json+oembed" href="${esc(oembed)}" title="${title}">`,
	].join("\n");
	const signIn = `/login?return=${encodeURIComponent(`/s/${token}`)}`;
	return `<!doctype html>
<html lang="en" class="bp6-dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${meta}
<style>${FONTS}</style>
<link rel="stylesheet" href="/s/assets/app.css">
<noscript><style>${STYLE}</style></noscript>
</head>
<body class="bp6-dark">
<div id="root" data-public-token="${esc(token)}"${image ? "" : ' data-preview="1"'}></div>
<noscript>
<header class="pl-bar"><span class="pl-site">${esc(siteName())}</span><span class="pl-muted">${esc(snapshot.label)}</span><span class="pl-spacer"></span>${image ? `<a class="bp6-button" href="${esc(signIn)}">Sign in</a>` : ""}</header>
<main><h1>${title}</h1>${snapshot.graph ? `<p class="pl-muted">${description}</p>` : ""}${renderBody(snapshot)}</main>
<footer>View-only snapshot published ${esc(publishedAt.toISOString().slice(0, 10))}.</footer>
</noscript>
<script src="/s/assets/app.js"></script>
</body>
</html>`;
};

const cardSvg = (snapshot: Snapshot) => {
	const words = snapshot.title.split(/\s+/);
	const lines: string[] = [];
	for (const word of words) {
		const last = lines.at(-1);
		if (last !== undefined && `${last} ${word}`.length <= 28) lines[lines.length - 1] = `${last} ${word}`;
		else lines.push(word.slice(0, 28));
	}
	const shown = lines.slice(0, 3);
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" viewBox="0 0 ${IMAGE_WIDTH} ${IMAGE_HEIGHT}"><rect width="100%" height="100%" fill="#1c2127"/><rect x="0" y="0" width="12" height="${IMAGE_HEIGHT}" fill="#2d72d2"/><text x="80" y="140" fill="#abb3bf" font-family="Helvetica, Arial, sans-serif" font-size="36">${esc(snapshot.label)}</text>${shown.map((line, i) => `<text x="80" y="${250 + i * 84}" fill="#f6f7f9" font-family="Helvetica, Arial, sans-serif" font-size="72" font-weight="600">${esc(line)}</text>`).join("")}<text x="80" y="560" fill="#abb3bf" font-family="Helvetica, Arial, sans-serif" font-size="30">${esc(siteName())}</text></svg>`;
};

let imageQueue: Promise<unknown> = Promise.resolve();

const PREVIEW_ORIGIN = "http://snapshot.invalid";

const snapshotData = (row: Pick<LinkRow, "token" | "kind" | "snapshot" | "published_at">) => {
	const { item, ontology, title, label, version, responses, people } = row.snapshot;
	const kind = row.kind as FileKind;
	return { version, token: row.token, kind, app: fileKinds[kind]?.app ?? "", param: fileKinds[kind]?.param ?? "", title, label, publishedAt: row.published_at.toISOString(), item: item ?? null, ontology: ontology ?? { types: [], objects: [] }, responses: responses ?? {}, people: people ?? [] };
};

const screenshot = async (token: string, html: string, data: unknown) => {
	const { chromium } = await import("playwright-core");
	const { gothamPublicAsset } = await import("../services/gotham");
	const browser = await chromium.launch({ headless: true, timeout: 15_000 });
	try {
		const page = await browser.newPage({ viewport: { width: IMAGE_WIDTH, height: IMAGE_HEIGHT } });
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== PREVIEW_ORIGIN) return route.abort();
			if (url.pathname === `/s/${token}`) return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
			if (url.pathname === `/s/${token}/data`) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
			const asset = url.pathname.startsWith("/s/assets/") ? await gothamPublicAsset(url.pathname) : undefined;
			if (!asset) return route.abort();
			return route.fulfill({ status: asset.status, contentType: asset.headers.get("content-type") ?? undefined, body: Buffer.from(await asset.arrayBuffer()) });
		});
		await page.goto(`${PREVIEW_ORIGIN}/s/${token}`, { timeout: 20_000 });
		await page.waitForSelector(".gx-shell .gx-main > *", { timeout: 20_000 });
		await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
		await page.waitForTimeout(500);
		return new Uint8Array(await page.screenshot({ type: "png", timeout: 10_000 }));
	} finally {
		await browser.close();
	}
};

const captureImage = (rid: string, token: string, snapshot: Snapshot, publishedAt: Date) => {
	if (process.env.FOSSANTIR_SHARE_IMAGES === "0") return imageQueue;
	imageQueue = imageQueue
		.then(async () => {
			const png = await screenshot(token, pageHtml(snapshot, token, PREVIEW_ORIGIN, publishedAt, false), snapshotData({ token, kind: snapshot.kind, snapshot, published_at: publishedAt }));
			await pg`update gotham_public_links set image = ${png} where rid = ${rid} and token = ${token} and date_trunc('milliseconds', published_at) = ${publishedAt}`;
		})
		.catch((e) => console.warn("[public-links] snapshot image skipped:", e instanceof Error ? e.message.split("\n")[0] : e));
	return imageQueue;
};

export const publicLinkImagesSettled = () => imageQueue;

const linkView = async (row: LinkRow) => {
	const [{ count }] = (await pg`select count(*)::int as count from gotham_public_link_views where rid = ${row.rid} and token = ${row.token}`) as { count: number }[];
	return { path: `/s/${row.token}`, token: row.token, createdAt: row.created_at.toISOString(), createdBy: row.created_by, publishedAt: row.published_at.toISOString(), publishedBy: row.published_by, expiresAt: row.expires_at.toISOString(), views: count };
};

const selectLink = async (rid: string) => ((await pg`select * from gotham_public_links where rid = ${rid}`) as LinkRow[])[0];

const daysFrom = (input: Entry) => {
	const raw = input.expiresInDays ?? DEFAULT_DAYS;
	const days = Number(raw);
	if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) return undefined;
	return days;
};

const expiry = (days: number) => new Date(Date.now() + days * 86_400_000);

export const publicLinksApi = async (me: CurrentUser, path: string, method: string, body: () => Promise<unknown>) => {
	const match = path.match(/^\/gotham\/api\/public-links\/([^/]+)(?:\/(republish|regenerate))?$/);
	if (!match) return undefined;
	await migrate();
	const [, rid, action] = match;
	const [item] = (await pg`select kind, data from gotham_items where id = ${rid}`) as { kind: string; data: Entry }[];
	const resource = byRid(rid);
	if (!item || !resource || isTrashed(resource) || !(await authorize(rid, READ, me)).allowed) return error(404, "NOT_FOUND", "Gotham:ItemNotFound", { rid });
	if (!shareableKind(item.kind)) return error(400, "INVALID_ARGUMENT", "Gotham:NotShareable", { kind: item.kind });
	const kind = item.kind;
	const allowed = await publicLinksEnabled();
	const canManage = (await authorize(rid, WRITE, me)).allowed;
	const existing = await selectLink(rid);
	if (method === "GET" && !action) return json({ allowed, canManage, link: existing ? await linkView(existing) : null });
	if (!canManage) return error(403, "PERMISSION_DENIED", "Gotham:PermissionDenied", { reason: "you need edit access to share this publicly" });
	const limited = consumeRateLimit("pgWrite", `user:${me.id}`);
	if (!limited.allowed) return rateLimitResponse(limited);
	if (method === "DELETE" && !action) {
		await pg`delete from gotham_public_links where rid = ${rid}`;
		return json({ allowed, canManage, link: null });
	}
	if (!allowed) return error(403, "PERMISSION_DENIED", "Gotham:PublicLinksDisabled", { reason: "an admin turned off public links" });
	const input = ((await body().catch(() => ({}))) ?? {}) as Entry;
	const publish = async (token: string, expiresAt: Date) => {
		const snapshot = await buildSnapshot(me, kind, item.data);
		const [row] = (await pg`insert into gotham_public_links (rid, kind, token, snapshot, image, created_by, published_by, expires_at)
			values (${rid}, ${kind}, ${token}, ${snapshot}, null, ${me.id}, ${me.id}, ${expiresAt})
			on conflict (rid) do update set kind = excluded.kind, token = excluded.token, snapshot = excluded.snapshot, image = null, published_by = excluded.published_by, published_at = now(), expires_at = excluded.expires_at
			returning *`) as LinkRow[];
		void captureImage(rid, row.token, row.snapshot, row.published_at);
		return row;
	};
	if (method === "POST" && !action) {
		if (existing) return json({ allowed, canManage, link: await linkView(existing) });
		const days = daysFrom(input);
		if (!days) return error(400, "INVALID_ARGUMENT", "Gotham:InvalidExpiry", { max: MAX_DAYS });
		return json({ allowed, canManage, link: await linkView(await publish(newToken(), expiry(days))) });
	}
	if (!existing) return error(404, "NOT_FOUND", "Gotham:PublicLinkNotFound", { rid });
	if (method === "PATCH" && !action) {
		const days = daysFrom(input);
		if (!days) return error(400, "INVALID_ARGUMENT", "Gotham:InvalidExpiry", { max: MAX_DAYS });
		const [row] = (await pg`update gotham_public_links set expires_at = ${expiry(days)} where rid = ${rid} returning *`) as LinkRow[];
		return json({ allowed, canManage, link: await linkView(row) });
	}
	if (method === "POST" && action === "republish") return json({ allowed, canManage, link: await linkView(await publish(existing.token, existing.expires_at)) });
	if (method === "POST" && action === "regenerate") {
		const [row] = (await pg`update gotham_public_links set token = ${newToken()} where rid = ${rid} returning *`) as LinkRow[];
		return json({ allowed, canManage, link: await linkView(row) });
	}
	return error(405, "INVALID_ARGUMENT", "Gotham:MethodNotAllowed");
};

const liveLink = async (token: string) => {
	if (!tokenShape.test(token)) return undefined;
	if (!(await publicLinksEnabled())) return undefined;
	await migrate();
	const [row] = (await pg`select * from gotham_public_links where token = ${token} and expires_at > now()`) as LinkRow[];
	if (!row) return undefined;
	const resource = byRid(row.rid);
	if (!resource || isTrashed(resource)) return undefined;
	return row;
};

const PAGE_HEADERS = {
	"content-type": "text/html; charset=utf-8",
	"cache-control": "no-store",
	"referrer-policy": "no-referrer",
	"x-robots-tag": "noindex",
	"content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https:; connect-src 'self' https:; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export const isPublicLinkPath = (path: string) => path === "/oembed" || /^\/s\/[^/]+(?:\/image|\/data)?$/.test(path);

export const publicLinkRoute = async (req: Request, url: URL, path: string, ip: string) => {
	if (!isPublicLinkPath(path)) return undefined;
	const decision = consumeRateLimit("share", `ip:${ip || "local"}`);
	if (!decision.allowed) return rateLimitResponse(decision);
	if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
	const origin = publicOrigin(req);
	if (path === "/oembed") {
		const target = url.searchParams.get("url") ?? "";
		const format = url.searchParams.get("format") ?? "json";
		if (format !== "json") return new Response("only json is supported", { status: 501 });
		let token = "";
		try {
			const parsed = new URL(target);
			token = parsed.origin === origin ? (parsed.pathname.match(/^\/s\/([^/]+)$/)?.[1] ?? "") : "";
		} catch {
			return notFoundText();
		}
		const row = await liveLink(token);
		if (!row) return notFoundText();
		return json(
			{
				version: "1.0",
				type: "link",
				title: row.snapshot.title,
				description: row.snapshot.description,
				provider_name: siteName(),
				provider_url: origin,
				cache_age: 3600,
				thumbnail_url: `${origin}/s/${row.token}/image`,
				thumbnail_width: IMAGE_WIDTH,
				thumbnail_height: IMAGE_HEIGHT,
			},
			{ headers: { "cache-control": "no-store" } },
		);
	}
	const [, , token, sub] = path.split("/");
	const row = await liveLink(token);
	if (!row) return notFoundText();
	if (sub === "data") return json(snapshotData(row), { headers: { "cache-control": "no-store", "x-robots-tag": "noindex", "content-security-policy": "default-src 'none'" } });
	if (sub === "image") {
		const headers = { "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" };
		if (row.image) return new Response(row.image, { headers: { ...headers, "content-type": "image/png" } });
		return new Response(cardSvg(row.snapshot), { headers: { ...headers, "content-type": "image/svg+xml" } });
	}
	if (req.method === "GET")
		await pg`insert into gotham_public_link_views (token, rid, ip, user_agent) values (${row.token}, ${row.rid}, ${ip}, ${(req.headers.get("user-agent") ?? "").slice(0, 500)})`;
	return new Response(pageHtml(row.snapshot, row.token, origin, row.published_at), { headers: PAGE_HEADERS });
};

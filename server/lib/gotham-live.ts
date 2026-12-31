import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { pg } from "../db";
import { json } from "../router";
import type { CurrentUser } from "./current-user";
import { pinnedRequest, publicAddress } from "./gotham-chat";
import { aircraftFeature, type LiveFeature, normalizeCsv, normalizeGeoJson, normalizeOpenSky, normalizeOrbits, normalizeReadsb } from "./gotham-live-normalize";
import { type CatalogEntry, catalogEntry, celestrakGroups, cleanOmm, type Omm, type Satcat } from "./gotham-orbits";
import { consumeRateLimit, rateLimitResponse } from "./rate-limit";

const CATALOG_TTL_MS = 4 * 3_600_000;
const FETCH_TIMEOUT = 8000;
const SOURCE_BYTES = 8 * 1024 * 1024;
const CATALOG_BYTES = 64 * 1024 * 1024;

const celestrakBase = () => process.env.FOSSANTIR_CELESTRAK_URL ?? "https://celestrak.org";
const adsbLolBase = () => process.env.FOSSANTIR_ADSBLOL_URL ?? "https://api.adsb.lol";
const openSkyBase = () => process.env.FOSSANTIR_OPENSKY_URL ?? "https://opensky-network.org";

export const sourceKinds = ["adsb", "tle", "geojson", "csv"] as const;
export type SourceKind = (typeof sourceKinds)[number] | "orbits";

export type LiveSource = {
	id: string;
	name: string;
	kind: SourceKind;
	url?: string;
	refreshSeconds: number;
	color: string;
	icon: string;
	builtin: boolean;
	group?: string;
	allowPrivate?: boolean;
	area?: boolean;
};

const groupLabels: Record<string, string> = {
	stations: "space stations",
	starlink: "Starlink",
	oneweb: "OneWeb",
	weather: "weather",
	gnss: "navigation",
	resource: "Earth imaging",
	science: "science",
	active: "all active",
};

export const builtinSources: LiveSource[] = [
	{ id: "adsb-lol", name: "Planes from adsb.lol", kind: "adsb", refreshSeconds: 10, color: "#FBD065", icon: "airplane", builtin: true, area: true },
	{ id: "opensky", name: "Planes from OpenSky", kind: "adsb", refreshSeconds: 60, color: "#F5C26B", icon: "airplane", builtin: true, area: true },
	{ id: "iss", name: "The ISS", kind: "orbits", refreshSeconds: 3600, color: "#FFFFFF", icon: "satellite", builtin: true, group: "iss" },
	...celestrakGroups.map((group): LiveSource => ({ id: `celestrak-${group}`, name: `Satellites from CelesTrak, ${groupLabels[group]}`, kind: "orbits", refreshSeconds: 3600, color: "#4C90F0", icon: "satellite", builtin: true, group })),
];

const readCapped = async (response: Response, cap: number) => {
	const reader = response.body?.getReader();
	if (!reader) return "";
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > cap) {
			await reader.cancel().catch(() => undefined);
			throw new Error(`response is larger than ${Math.round(cap / 1024 / 1024)} MB`);
		}
		chunks.push(value);
	}
	return new TextDecoder().decode(Buffer.concat(chunks));
};

const trustedFetch = async (url: string, cap: number, timeout = FETCH_TIMEOUT) => {
	const response = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { accept: "application/json, text/plain, */*", "user-agent": "fossantir-gotham/1.0" } });
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		throw new Error(`upstream returned ${response.status}`);
	}
	return readCapped(response, cap);
};

const anyAddress = async (target: URL) => {
	if (target.protocol !== "http:" && target.protocol !== "https:") return undefined;
	if (target.username || target.password) return undefined;
	const host = target.hostname.replace(/^\[|\]$/g, "");
	if (!host) return undefined;
	if (isIP(host)) return host;
	const list = await dnsLookup(host, { all: true }).catch(() => []);
	return list[0]?.address;
};

export const guardedFetch = async (raw: string, allowPrivate: boolean, cap = SOURCE_BYTES) => {
	let target = new URL(raw);
	const signal = AbortSignal.timeout(FETCH_TIMEOUT);
	for (let hop = 0; hop < 4; hop++) {
		const address = allowPrivate ? await anyAddress(target) : await publicAddress(target);
		if (!address) throw new Error("this url is not allowed");
		const pinned = pinnedRequest(target, address);
		const response = await fetch(pinned.url, { redirect: "manual", signal, tls: pinned.tls, headers: { host: pinned.host, accept: "application/json, text/csv, text/plain, */*", "user-agent": "fossantir-gotham/1.0" } } as RequestInit);
		const location = response.headers.get("location");
		if (response.status >= 300 && response.status < 400 && location) {
			await response.body?.cancel().catch(() => undefined);
			target = new URL(location, target);
			continue;
		}
		if (!response.ok) {
			await response.body?.cancel().catch(() => undefined);
			throw new Error(`upstream returned ${response.status}`);
		}
		return readCapped(response, cap);
	}
	throw new Error("too many redirects");
};

type CatalogRow = { norad: number; name: string; groups: string[]; omm: Omm; owner: string | null; launch_date: string | Date | null };

let refreshing: Promise<void> | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let catalogCache: { at: number; body: string } | undefined;

const fetchGroup = async (group: string) => {
	const text = await trustedFetch(`${celestrakBase()}/NORAD/elements/gp.php?GROUP=${group}&FORMAT=json`, CATALOG_BYTES, 60_000);
	const parsed = JSON.parse(text) as unknown;
	if (!Array.isArray(parsed)) throw new Error(text.slice(0, 200));
	return parsed.map(cleanOmm).filter((o): o is Omm => !!o);
};

const fetchSatcat = async () => {
	const text = await trustedFetch(`${celestrakBase()}/satcat/records.php?GROUP=active&FORMAT=json`, CATALOG_BYTES, 60_000);
	const parsed = JSON.parse(text) as unknown;
	return Array.isArray(parsed) ? (parsed as Satcat[]) : [];
};

const record = (name: string, count: number, error?: string) =>
	pg`insert into gotham_satellite_fetches (name, fetched_at, count, error) values (${name}, now(), ${count}, ${error ?? null})
		on conflict (name) do update set fetched_at = excluded.fetched_at, count = excluded.count, error = excluded.error`;

export const refreshCatalog = async () => {
	const merged = new Map<number, { omm: Omm; groups: Set<string> }>();
	const done: string[] = [];
	for (const group of celestrakGroups) {
		try {
			const list = await fetchGroup(group);
			for (const omm of list) {
				const entry = merged.get(omm.NORAD_CAT_ID) ?? { omm, groups: new Set<string>() };
				entry.groups.add(group);
				merged.set(omm.NORAD_CAT_ID, entry);
			}
			done.push(group);
			await record(group, list.length);
		} catch (e) {
			await record(group, 0, String((e as Error).message ?? e).slice(0, 500));
		}
	}
	const satcat = await fetchSatcat().then(
		async (list) => {
			await record("satcat", list.length);
			return new Map(list.map((s) => [Number(s.NORAD_CAT_ID), s]));
		},
		async (e) => {
			await record("satcat", 0, String((e as Error).message ?? e).slice(0, 500));
			return new Map<number, Satcat>();
		},
	);
	if (!merged.size) return;
	const rows = [...merged.values()].map(({ omm, groups }) => {
		const meta = satcat.get(omm.NORAD_CAT_ID);
		return { norad: omm.NORAD_CAT_ID, name: omm.OBJECT_NAME, groups: [...groups], omm, owner: meta?.OWNER || null, launch_date: meta?.LAUNCH_DATE || null };
	});
	await pg.begin(async (tx) => {
		for (let i = 0; i < rows.length; i += 2000) {
			const chunk = JSON.stringify(rows.slice(i, i + 2000));
			await tx`insert into gotham_satellites (norad, name, groups, omm, owner, launch_date, updated_at)
				select r.norad, r.name, array(select jsonb_array_elements_text(r.groups)), r.omm, coalesce(r.owner, s.owner), coalesce(r.launch_date, s.launch_date), now()
				from jsonb_to_recordset(${chunk}::text::jsonb) as r(norad int, name text, groups jsonb, omm jsonb, owner text, launch_date date)
				left join gotham_satellites s on s.norad = r.norad
				on conflict (norad) do update set name = excluded.name, groups = excluded.groups, omm = excluded.omm, owner = excluded.owner, launch_date = excluded.launch_date, updated_at = now()`;
		}
		if (done.length === celestrakGroups.length) await tx`delete from gotham_satellites where updated_at < now() - interval '1 minute'`;
	});
	catalogCache = undefined;
};

const startRefresh = () => {
	refreshing ??= refreshCatalog()
		.catch((e) => console.error("[gotham] satellite refresh failed", e))
		.finally(() => {
			refreshing = undefined;
		});
	return refreshing;
};

const ensureCatalog = async () => {
	timer ??= setInterval(startRefresh, CATALOG_TTL_MS);
	timer.unref?.();
	const [state] = (await pg`select max(fetched_at) as at, (select count(*)::int from gotham_satellites) as count from gotham_satellite_fetches where error is null`) as { at: Date | null; count: number }[];
	const stale = !state?.at || Date.now() - new Date(state.at).getTime() > CATALOG_TTL_MS;
	if (!state?.count) await startRefresh();
	else if (stale) startRefresh();
};

const entries = async (where?: { group?: string; norad?: number }) => {
	const rows = (where?.norad
		? await pg`select norad, name, groups, omm, owner, launch_date from gotham_satellites where norad = ${where.norad}`
		: where?.group && where.group !== "active"
			? await pg`select norad, name, groups, omm, owner, launch_date from gotham_satellites where ${where.group} = any(groups)`
			: await pg`select norad, name, groups, omm, owner, launch_date from gotham_satellites`) as CatalogRow[];
	return rows
		.map((r) => catalogEntry(r.omm, r.groups, r.owner ?? undefined, r.launch_date ? new Date(r.launch_date).toISOString().slice(0, 10) : undefined))
		.filter((e): e is CatalogEntry => !!e)
		.sort((a, b) => a.id - b.id);
};

const compact = (e: CatalogEntry) => {
	const { omm, ...rest } = e;
	return { ...rest, e: [omm.EPOCH, omm.MEAN_MOTION, omm.ECCENTRICITY, omm.INCLINATION, omm.RA_OF_ASC_NODE, omm.ARG_OF_PERICENTER, omm.MEAN_ANOMALY, omm.BSTAR, omm.MEAN_MOTION_DOT, omm.MEAN_MOTION_DDOT] };
};

const catalogRoute = async () => {
	await ensureCatalog();
	if (catalogCache && Date.now() - catalogCache.at < 60_000) return new Response(catalogCache.body, { headers: { "content-type": "application/json" } });
	const list = await entries();
	const fetches = (await pg`select name, fetched_at, count, error from gotham_satellite_fetches order by name`) as { name: string; fetched_at: Date; count: number; error: string | null }[];
	const body = JSON.stringify({ refreshedAt: fetches.filter((f) => !f.error).map((f) => f.fetched_at).sort().at(-1) ?? null, fetches, count: list.length, satellites: list.map(compact) });
	catalogCache = { at: Date.now(), body };
	return new Response(body, { headers: { "content-type": "application/json" } });
};

export type SavedSource = Record<string, unknown> & { id: string; title?: string };

export const sourceFromSaved = (s: SavedSource): LiveSource => ({
	id: s.id,
	name: String(s.title ?? "Untitled source"),
	kind: (sourceKinds as readonly string[]).includes(String(s.kind)) ? (s.kind as SourceKind) : "geojson",
	url: typeof s.url === "string" ? s.url : undefined,
	refreshSeconds: Number(s.refreshSeconds) || 60,
	color: typeof s.color === "string" ? s.color : "#4C90F0",
	icon: typeof s.icon === "string" ? s.icon : "layer",
	builtin: false,
	allowPrivate: s.allowPrivate === true,
});

export const cleanSource = (input: Record<string, unknown>, existing: Record<string, unknown> | undefined, isAdmin: boolean) => {
	const out: Record<string, unknown> = { ...input };
	const prior = existing ?? {};
	const kind = String(input.kind ?? prior.kind ?? "geojson");
	out.kind = (sourceKinds as readonly string[]).includes(kind) ? kind : "geojson";
	const rawUrl = String(input.url ?? prior.url ?? "").trim();
	const parsed = rawUrl.length <= 2048 ? URL.parse(rawUrl) : null;
	out.url = parsed && (parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password ? parsed.href : "";
	const refresh = Number(input.refreshSeconds ?? prior.refreshSeconds ?? 60);
	out.refreshSeconds = Number.isNaN(refresh) ? 60 : Math.min(86_400, Math.max(10, Math.round(refresh)));
	const color = String(input.color ?? prior.color ?? "#4C90F0");
	out.color = /^#[0-9a-f]{6}$/i.test(color) ? color : "#4C90F0";
	const icon = String(input.icon ?? prior.icon ?? "layer");
	out.icon = /^[a-z0-9-]{1,40}$/.test(icon) ? icon : "layer";
	out.allowPrivate = isAdmin ? Boolean(input.allowPrivate ?? prior.allowPrivate) : prior.allowPrivate === true && out.url === prior.url;
	return out;
};

type Payload = { features?: LiveFeature[]; orbits?: Omm[]; fetchedAt: string; error?: string; stale?: boolean };

const inflight = new Map<string, Promise<Payload>>();

const fetchSource = async (source: LiveSource, area: { lat: number; lon: number; km: number }): Promise<Omit<Payload, "fetchedAt">> => {
	if (source.id === "adsb-lol") {
		const nm = Math.min(250, Math.max(10, Math.round(area.km / 1.852)));
		const text = await trustedFetch(`${adsbLolBase()}/v2/lat/${area.lat.toFixed(2)}/lon/${area.lon.toFixed(2)}/dist/${nm}`, SOURCE_BYTES);
		return { features: normalizeReadsb(JSON.parse(text), "adsb.lol").map(aircraftFeature) };
	}
	if (source.id === "opensky") {
		const dLat = Math.min(30, area.km / 111);
		const dLon = Math.min(60, area.km / (111 * Math.max(0.2, Math.cos((area.lat * Math.PI) / 180))));
		const q = `lamin=${(area.lat - dLat).toFixed(2)}&lamax=${(area.lat + dLat).toFixed(2)}&lomin=${(area.lon - dLon).toFixed(2)}&lomax=${(area.lon + dLon).toFixed(2)}`;
		const text = await trustedFetch(`${openSkyBase()}/api/states/all?${q}`, SOURCE_BYTES);
		return { features: normalizeOpenSky(JSON.parse(text)).map(aircraftFeature) };
	}
	if (source.builtin && source.kind === "orbits") {
		await ensureCatalog();
		const list = source.id === "iss" ? await entries({ norad: 25544 }) : await entries({ group: source.group });
		return { orbits: list.map((e) => e.omm) };
	}
	if (!source.url) throw new Error("this source has no url");
	const text = await guardedFetch(source.url, source.allowPrivate === true);
	if (source.kind === "adsb") return { features: normalizeReadsb(JSON.parse(text), source.name).map(aircraftFeature) };
	if (source.kind === "tle") return { orbits: normalizeOrbits(text) };
	if (source.kind === "csv") return { features: normalizeCsv(text, source.name) };
	return { features: normalizeGeoJson(JSON.parse(text), source.name) };
};

const sourceData = async (source: LiveSource, url: URL) => {
	const lat = Math.max(-89, Math.min(89, Number(url.searchParams.get("lat") ?? 0) || 0));
	const lon = Math.max(-180, Math.min(180, Number(url.searchParams.get("lon") ?? 0) || 0));
	const km = Math.max(20, Math.min(3000, Number(url.searchParams.get("km") ?? 400) || 400));
	const area = source.area ? { lat: Math.round(lat), lon: Math.round(lon), km: Math.round(km / 100) * 100 || 100 } : { lat: 0, lon: 0, km: 0 };
	const key = source.area ? `${source.id}:${area.lat}:${area.lon}:${area.km}` : source.id;
	const [cached] = (await pg`select value, expires_at > now() as fresh from gotham_live_cache where key = ${key}`) as { value: Payload; fresh: boolean }[];
	if (cached?.fresh) return cached.value;
	const running = inflight.get(key);
	if (running) return running;
	const decision = consumeRateLimit("external", `live:${source.id}`);
	if (!decision.allowed) return cached ? { ...cached.value, stale: true } : { fetchedAt: new Date().toISOString(), features: [], error: "this source is rate limited, try again shortly" };
	const job = (async (): Promise<Payload> => {
		try {
			const value: Payload = { ...(await fetchSource(source, area)), fetchedAt: new Date().toISOString() };
			await pg`insert into gotham_live_cache (key, value, expires_at) values (${key}, ${JSON.stringify(value)}::text::jsonb, now() + make_interval(secs => ${source.refreshSeconds}))
				on conflict (key) do update set value = excluded.value, expires_at = excluded.expires_at, fetched_at = now()`;
			if (Math.random() < 0.02) await pg`delete from gotham_live_cache where expires_at < now() - interval '1 day'`;
			return value;
		} catch (e) {
			const error = String((e as Error).message ?? e).slice(0, 300);
			if (cached) return { ...cached.value, stale: true, error };
			return { fetchedAt: new Date().toISOString(), features: [], error };
		} finally {
			inflight.delete(key);
		}
	})();
	inflight.set(key, job);
	return job;
};

const publicSource = ({ allowPrivate, ...s }: LiveSource, me: CurrentUser) => (me.isAdmin ? { ...s, allowPrivate } : { ...s, url: s.builtin ? undefined : s.url });

export type SourceLookup = { list: () => Promise<SavedSource[]>; get: (id: string) => Promise<SavedSource | undefined> };

export const liveApi = async (me: CurrentUser, path: string, method: string, url: URL, lookup: SourceLookup) => {
	const isCatalog = path === "/gotham/api/satellites";
	const isList = path === "/gotham/api/live/sources";
	const dataId = path.match(/^\/gotham\/api\/live\/sources\/([^/]+)\/data$/)?.[1];
	if (!isCatalog && !isList && !dataId) return undefined;
	if (method !== "GET") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Gotham:MethodNotAllowed" }, 405);
	const decision = consumeRateLimit("read", `live:${me.id}`);
	if (!decision.allowed) return rateLimitResponse(decision);
	if (isCatalog) return catalogRoute();
	if (isList) {
		const saved = (await lookup.list()).map(sourceFromSaved);
		return json({ data: [...builtinSources, ...saved].map((s) => publicSource(s, me)) });
	}
	const id = decodeURIComponent(dataId as string);
	const builtin = builtinSources.find((s) => s.id === id);
	const saved = builtin ? undefined : await lookup.get(id);
	const source = builtin ?? (saved && sourceFromSaved(saved));
	if (!source) return json({ errorCode: "NOT_FOUND", errorName: "Gotham:SourceNotFound" }, 404);
	return json({ id: source.id, kind: source.kind, ...(await sourceData(source, url)) });
};

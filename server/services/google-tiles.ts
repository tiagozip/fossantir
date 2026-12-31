import { existsSync, readFileSync } from "node:fs";
import { checkRateLimit } from "../lib/rate-limit";
import type { Ctx, Service } from "../router";

const prefix = "/fossantir/tiles/google";
const variants: Record<string, Record<string, unknown>> = {
	satellite: { mapType: "satellite" },
	hybrid: { mapType: "satellite", layerTypes: ["layerRoadmap"] },
};
const contentTypes: Record<string, string> = {
	jpeg: "image/jpeg",
	png: "image/png",
};

type Session = { token: string; expiresAt: number; format: string };

const sessions = new Map<string, Session>();
const pendingSessions = new Map<string, Promise<Session | undefined>>();

export const googleKey = () => {
	const direct = process.env.FOSSANTIR_GOOGLE_MAPS_KEY?.trim();
	if (direct) return direct;
	const path = process.env.FOSSANTIR_GOOGLE_MAPS_KEY_FILE;
	if (!path || !existsSync(path)) return undefined;
	return readFileSync(path, "utf8").trim() || undefined;
};

export const googleTilesEnabled = () =>
	process.env.FOSSANTIR_GOOGLE_TILES !== "off";

const base = () =>
	(
		process.env.FOSSANTIR_GOOGLE_TILES_BASE ?? "https://tile.googleapis.com"
	).replace(/\/$/, "");

const createSession = async (variant: string) => {
	const key = googleKey();
	if (!key) return undefined;
	const response = await fetch(
		`${base()}/v1/createSession?key=${encodeURIComponent(key)}`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				language: "en-US",
				region: "US",
				...variants[variant],
			}),
		},
	);
	if (!response.ok) return undefined;
	const data = (await response.json()) as {
		session?: string;
		expiry?: string;
		imageFormat?: string;
	};
	if (!data.session) return undefined;
	const session = {
		token: data.session,
		expiresAt: Number(data.expiry) * 1000 || Date.now() + 6 * 24 * 3600 * 1000,
		format: data.imageFormat ?? "jpeg",
	};
	sessions.set(variant, session);
	return session;
};

const sessionFor = async (variant: string, refresh = false) => {
	const current = sessions.get(variant);
	if (!refresh && current && current.expiresAt - Date.now() > 60_000)
		return current;
	const pending = pendingSessions.get(variant);
	if (pending) return pending;
	const created = createSession(variant).finally(() =>
		pendingSessions.delete(variant),
	);
	pendingSessions.set(variant, created);
	return created;
};

const tileResponse = (data: ArrayBuffer | Uint8Array, format: string) =>
	new Response(data, {
		headers: {
			"content-type": contentTypes[format] ?? "image/jpeg",
			"cache-control": "private, max-age=3600",
		},
	});

const layers: Record<string, string> = { satellite: "s", hybrid: "y" };

const fetchPublicTile = async (
	variant: string,
	z: string,
	x: string,
	y: string,
) => {
	const server = (Number(x) + Number(y)) % 4;
	const upstream = await fetch(
		`https://mt${server}.google.com/vt/lyrs=${layers[variant]}&x=${x}&y=${y}&z=${z}`,
		{ headers: { "user-agent": "Mozilla/5.0" } },
	);
	if (upstream.status === 404) return new Response(null, { status: 204 });
	if (!upstream.ok)
		return new Response("google tiles unavailable", { status: 502 });
	const data = new Uint8Array(await upstream.arrayBuffer());
	return tileResponse(data, "jpeg");
};

const fetchTile = async (
	variant: string,
	z: string,
	x: string,
	y: string,
	refresh: boolean,
): Promise<Response> => {
	if (!googleKey()) return fetchPublicTile(variant, z, x, y);
	const session = await sessionFor(variant, refresh);
	const key = googleKey();
	if (!session || !key)
		return new Response("google tiles unavailable", { status: 502 });
	const upstream = await fetch(
		`${base()}/v1/2dtiles/${z}/${x}/${y}?session=${encodeURIComponent(session.token)}&key=${encodeURIComponent(key)}`,
	);
	if (!refresh && [400, 401, 403].includes(upstream.status))
		return fetchTile(variant, z, x, y, true);
	if (upstream.status === 404) return new Response(null, { status: 204 });
	if (!upstream.ok)
		return new Response("google tiles unavailable", { status: 502 });
	const data = new Uint8Array(await upstream.arrayBuffer());
	return tileResponse(data, session.format);
};

const attribution = async (variant: string, url: URL) => {
	if (!googleKey()) return Response.json({ copyright: "Imagery © Google" });
	const session = await sessionFor(variant);
	const key = googleKey();
	if (!session || !key) return new Response("unavailable", { status: 502 });
	const query = new URLSearchParams({ session: session.token, key });
	for (const name of ["zoom", "north", "south", "east", "west"]) {
		const value = url.searchParams.get(name);
		if (!value) return new Response("bad request", { status: 400 });
		query.set(name, value);
	}
	const upstream = await fetch(`${base()}/tile/v1/viewport?${query}`);
	if (!upstream.ok) return new Response("unavailable", { status: 502 });
	const data = (await upstream.json()) as { copyright?: string };
	return Response.json({ copyright: data.copyright ?? "" });
};

export default {
	name: "google-tiles",
	prefix,
	async handle({ req, path, method, url }: Ctx) {
		if (method !== "GET") return undefined;
		const rest = path.slice(prefix.length);
		if (!googleTilesEnabled())
			return new Response("not configured", { status: 404 });
		const limited = checkRateLimit(
			"external",
			req,
			"rate limit exceeded on google tiles proxy",
		);
		if (limited) return limited;
		const viewport = rest.match(/^\/(satellite|hybrid)\/attribution$/);
		if (viewport) return attribution(viewport[1], url);
		const match = rest.match(
			/^(?:\/(satellite|hybrid))?\/(\d+)\/(\d+)\/(\d+)$/,
		);
		if (!match) return new Response("not found", { status: 404 });
		const [, variant = "satellite", z, x, y] = match;
		return fetchTile(variant, z, x, y, false);
	},
} satisfies Service;

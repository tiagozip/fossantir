import { createHash } from "node:crypto";
import { migrate, pg } from "../db";
import { readDocuments } from "../lib/app-config-store";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";
import { tiles2Api } from "./tiles2";

const prefix = "/ai-fde/api/debug";
const active = new Map<string, { sourceId: string; coordinate: { z: number; x: number; y: number }; startedAt: string; stack: string }>();
const requestTile = (ctx: Ctx, rest: string) => {
	const url = new URL(`/tiles2/api${rest}${ctx.url.search}`, ctx.url.origin);
	return tiles2Api.handle({ ...ctx, path: url.pathname, url });
};
const validZoom = (z: number) => Number.isInteger(z) && z >= 0 && z <= 22;
const validCoordinate = (z: number, x: number, y: number) => validZoom(z) && Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z;
const latitude = (y: number, z: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) * 180 / Math.PI;
const bounds = (z: number, x: number, y: number) => ({
	southWest: { lat: latitude(y + 1, z), lon: x / 2 ** z * 360 - 180 },
	northEast: { lat: latitude(y, z), lon: (x + 1) / 2 ** z * 360 - 180 },
});
const configuredSources = async () => {
	const documents = await readDocuments();
	const found = new Map<string, Record<string, unknown>>();
	for (const [key, revisions] of Object.entries(documents)) {
		if (!key.startsWith("appconfig-tiles2-mt-config|")) continue;
		const sources = (revisions[0]?.content as { sources?: unknown } | undefined)?.sources;
		if (!Array.isArray(sources)) continue;
		for (const entry of sources) {
			if (!entry || typeof entry !== "object" || typeof (entry as { id?: unknown }).id !== "string") continue;
			found.set((entry as { id: string }).id, entry as Record<string, unknown>);
		}
	}
	return found;
};
const metricRows = () => pg`select source_id as "sourceId", count(*)::integer as requests,
	count(*) filter (where status >= 400)::integer as failures, sum(bytes)::bigint as bytes,
	avg(duration_ms)::double precision as "averageDurationMs", max(duration_ms)::double precision as "maxDurationMs",
	count(*) filter (where upstream)::integer as "upstreamRequests", max(loaded_at) as "lastLoadedAt"
	from tiles_debug_loads group by source_id order by source_id`;

export default {
	name: "tiles-debug",
	prefix,
	handle: async (ctx) => {
		if (ctx.method !== "GET") return undefined;
		const rest = ctx.path.slice(prefix.length);
		const coordinateRequest = /^\/inspect-slippy-tile-coordinate\/([^/]+)$/.exec(rest);
		const inspect = /^\/inspect-slippy-tile(-lat-lon)?\/([^/]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(rest);
		const check = /^\/source-config-check\/([^/]+)$/.exec(rest);
		const metrics = /^\/source-metrics(?:\/([^/]+))?$/.exec(rest);
		const stacks = rest === "/parallel-stacks/json" || rest === "/parallel-stacks/graph";
		const upstreamMetrics = rest === "/upstream/http/metrics";
		if (!coordinateRequest && !inspect && !check && !metrics && !stacks && !upstreamMetrics) return undefined;
		if (!currentUser().isAdmin) return permissionDenied();
		const decode = (value: string) => {
			try {
				return decodeURIComponent(value);
			} catch {
				return undefined;
			}
		};
		if (metrics || upstreamMetrics) {
			await migrate();
			if (upstreamMetrics) {
				const [http] = await pg`select count(*)::integer as requests,
					count(*) filter (where status >= 400)::integer as failures,
					coalesce(sum(bytes), 0)::bigint as bytes, coalesce(avg(duration_ms), 0)::double precision as "averageDurationMs"
					from tiles_debug_loads where upstream`;
				return json(http);
			}
			const rows = await metricRows();
			if (metrics?.[1]) {
				const sourceId = decode(metrics[1]);
				if (!sourceId) return invalidArgument();
				return json(rows.find((row) => row.sourceId === sourceId) ?? { sourceId, requests: 0, failures: 0, bytes: 0 });
			}
			const slower = ctx.url.searchParams.get("slowerThanMs");
			if (slower !== null && (!Number.isFinite(Number(slower)) || Number(slower) < 0)) return invalidArgument();
			const filtered = rows.filter((row) => (slower === null || row.maxDurationMs > Number(slower)) && (ctx.url.searchParams.get("failingOnly") !== "true" || row.failures > 0));
			return json({ sources: filtered.map((row) => ctx.url.searchParams.get("summaryOnly") === "true" ? { sourceId: row.sourceId, requests: row.requests, failures: row.failures } : row) });
		}
		if (stacks) {
			await migrate();
			const loads = await pg`select id, source_id as "sourceId", z, x, y, status, bytes from tiles_debug_loads order by id desc limit 100`;
			const snapshot = { active: [...active.values()], completed: loads };
			if (rest.endsWith("/json")) return json(snapshot);
			const graph = ["digraph tile_loads {", ...snapshot.active.map((item, i) => `${JSON.stringify(item.sourceId)} -> active_${i} [label=${JSON.stringify(`${item.coordinate.z}/${item.coordinate.x}/${item.coordinate.y}`)}];`), ...loads.map((item) => `${JSON.stringify(item.sourceId)} -> load_${item.id} [label=${JSON.stringify(`${item.z}/${item.x}/${item.y} status=${item.status} bytes=${item.bytes}`)}];`), "}"].join("\n");
			return new Response(graph, { headers: { "content-type": "application/octet-stream" } });
		}
		const sourceId = decode(coordinateRequest?.[1] ?? inspect?.[2] ?? check?.[1] ?? "");
		if (!sourceId) return invalidArgument();
		const sourceKey = sourceId.startsWith("s1.") ? Buffer.from(sourceId.slice(3), "base64url").toString("utf8") : sourceId;
		const appConfigSources = await configuredSources();
		const appConfigEntry = appConfigSources.get(sourceKey);
		const found = await requestTile(ctx, `/source/config/${encodeURIComponent(sourceId)}`);
		if (!found?.ok && !appConfigEntry) return found;
		const config = found?.ok ? await found.json() : {
			slippyExt: {
				minZoom: Number(appConfigEntry?.minZoom ?? 0),
				maxZoom: Number(appConfigEntry?.maxZoom ?? 22),
				effectiveResolution: Number(appConfigEntry?.tileSize ?? 256),
				supportedFormats: [{ tiling: "WEB_MERCATOR", dataFormat: String(appConfigEntry?.format ?? "IMAGERY") }],
			},
		};
		if (check) {
			const path = ctx.url.searchParams.get("path");
			const value = path ? path.split(".").reduce((value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined, config) : config;
			const formats = config.slippyExt.supportedFormats;
			const valid = value !== undefined && Number.isFinite(config.slippyExt.effectiveResolution) && config.slippyExt.effectiveResolution > 0 && config.slippyExt.minZoom <= config.slippyExt.maxZoom && formats.length > 0;
			return json({
				metadata: { origin: appConfigEntry ? "MT_APP_CONFIG" : sourceKey === "fossantir-grid" ? "LOCAL" : "RUNTIME_CONFIG" },
				connectivity: { status: "PASSED", messages: ["Source configuration resolved"] },
				upstreamFetch: { status: "SKIPPED", messages: ["Use tile inspection to perform a tile load"] },
				contentCorrectness: { status: valid ? "PASSED" : "FAILED", messages: valid ? [] : [path ? `Invalid configuration path: ${path}` : "Invalid zoom, resolution or formats"] },
			});
		}
		const scheme = ctx.url.searchParams.get("tilingScheme") ?? ctx.url.searchParams.get("tiling") ?? "WEB_MERCATOR";
		if (scheme !== "WEB_MERCATOR") return invalidArgument("Default:InvalidArgument", { tilingScheme: scheme });
		const numericParam = (key: string) => Number(ctx.url.searchParams.get(key)?.trim() || Number.NaN);
		const z = coordinateRequest ? numericParam("z") : Number(inspect?.[3]);
		const lat = numericParam("lat");
		const lon = numericParam("lon");
		if (coordinateRequest && (!validZoom(z) || !Number.isFinite(lat) || Math.abs(lat) > 85.0511287798066 || !Number.isFinite(lon) || Math.abs(lon) > 180)) return invalidArgument();
		const x = coordinateRequest ? Math.min(2 ** z - 1, Math.floor((lon + 180) / 360 * 2 ** z)) : Number(inspect?.[4]);
		const y = coordinateRequest ? Math.max(0, Math.min(2 ** z - 1, Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z))) : Number(inspect?.[5]);
		if (!validCoordinate(z, x, y) || z < config.slippyExt.minZoom || z > config.slippyExt.maxZoom) return invalidArgument();
		const coordinate = { z, x, y };
		const box = bounds(z, x, y);
		if (coordinateRequest || inspect?.[1]) return json({ coordinate, bounds: box, center: { lat: latitude(y + 0.5, z), lon: (x + 0.5) / 2 ** z * 360 - 180 } });
		const format = ctx.url.searchParams.get("format") ?? "IMAGERY";
		if (!found?.ok) return found;
		const upstream = sourceKey !== "fossantir-grid" && config.slippyExt.supportedFormats.some((entry: { dataFormat: string }) => entry.dataFormat === format);
		await migrate();
		const id = crypto.randomUUID();
		const started = performance.now();
		active.set(id, { sourceId: sourceKey, coordinate, startedAt: new Date().toISOString(), stack: new Error().stack ?? "" });
		try {
			const response = await requestTile(ctx, `/slippy/${encodeURIComponent(sourceId)}/${z}/${x}/${y}`);
			if (!response) return undefined;
			const hash = createHash("sha256");
			let bytes = 0;
			if (response.ok && response.body) {
				for await (const chunk of response.body) {
					bytes += chunk.byteLength;
					hash.update(chunk);
				}
			}
			const durationMs = performance.now() - started;
			await pg`insert into tiles_debug_loads (source_id, z, x, y, status, bytes, duration_ms, upstream) values (${sourceKey}, ${z}, ${x}, ${y}, ${response.status}, ${bytes}, ${durationMs}, ${upstream})`;
			if (!response.ok) return response;
			return json({ sourceId, coordinate, bounds: box, status: response.status, bytes, contentType: response.headers.get("content-type"), sha256: hash.digest("hex"), durationMs });
		} finally {
			active.delete(id);
		}
	},
} satisfies Service;

import { gridTile, tileSize } from "../lib/tiles2-grid";
import { type Ctx, json, type Service } from "../router";

const maxZoom = 22;
const bounds = {
	northEast: { lat: 85.0511287798, lng: 180 },
	southWest: { lat: -85.0511287798, lng: -180 },
};

type Upstream = { tiles: string; headers?: Record<string, string>; terrain: boolean };

type Config = ReturnType<typeof sourceConfig>;

const sourceConfig = (
	title: string,
	description: string,
	attribution: string,
	min: number,
	max: number,
	size: number,
) => ({
	title,
	description,
	attribution,
	bounds,
	layerPriority: 0,
	slippyExt: {
		minZoom: min,
		maxZoom: max,
		effectiveResolution: size,
		supportedFormats: [{ tiling: "WEB_MERCATOR", dataFormat: "IMAGERY" }],
		settingsPerTilingScheme: {
			WEB_MERCATOR: { zoomBounds: { minZoom: min, maxZoom: max } },
		},
	},
});

const gridSource = sourceConfig(
	"Offline grid",
	"graticule tiles generated locally, with the z/x/y address printed on every tile",
	"fossantir",
	0,
	maxZoom,
	tileSize,
);

const upstreams = new Map<string, Upstream>();

const idPattern = /^[a-zA-Z0-9-]+$/;

const configured = () => {
	const raw = process.env.FOSSANTIR_TILES2_SOURCES;
	const found: Record<string, Config> = {};
	upstreams.clear();
	if (!raw) return found;
	let entries: unknown;
	try {
		entries = JSON.parse(raw);
	} catch {
		console.error("[tiles2] FOSSANTIR_TILES2_SOURCES is not valid JSON");
		return found;
	}
	if (!Array.isArray(entries)) return found;
	for (const entry of entries) {
		if (
			typeof entry?.id !== "string" ||
			!idPattern.test(entry.id) ||
			typeof entry.tiles !== "string" ||
			!/^https?:\/\/.*\{z\}.*\{x\}.*\{y\}/.test(entry.tiles)
		)
			continue;
		found[entry.id] = sourceConfig(
			String(entry.title ?? entry.id),
			String(entry.description ?? ""),
			String(entry.attribution ?? ""),
			Number(entry.minZoom ?? 0),
			Number(entry.maxZoom ?? 19),
			Number(entry.tileSize ?? tileSize),
		);
		const terrain = entry.format === "CESIUM_QUANTIZED_MESH";
		if (terrain)
			found[entry.id].slippyExt.supportedFormats = [{ tiling: "WEB_MERCATOR", dataFormat: "CESIUM_QUANTIZED_MESH" }];
		upstreams.set(entry.id, { tiles: entry.tiles, headers: entry.headers, terrain });
	}
	return found;
};

const enabled = (): Record<string, Config> => ({
	...(process.env.FOSSANTIR_TILES2_GRID === "off"
		? {}
		: { "fossantir-grid": gridSource }),
	...configured(),
});

const notFound = (errorName = "SourceService:SourceNotFound") =>
	json({ errorCode: "NOT_FOUND", errorName }, { status: 404 });

const badRequest = (errorName: string) =>
	json({ errorCode: "INVALID_ARGUMENT", errorName }, { status: 400 });

const decodedId = (id: string) => id.startsWith("s1.")
	? Buffer.from(id.slice(3), "base64url").toString("utf8")
	: id;

const lookup = (id: string): Config | undefined => {
	const all = enabled();
	const source = decodedId(id);
	return Object.hasOwn(all, source) ? all[source] : undefined;
};

const pick = (ids: string[]) => {
	const successful: Record<string, unknown> = {};
	const errors: Record<string, string> = {};
	for (const id of ids) {
		const config = lookup(id);
		if (config) successful[id] = config;
		else errors[id] = "Source not found";
	}
	return { successful, errors };
};

const tileUrl = (ctx: Ctx, prefix: string, id: string) =>
	`${ctx.url.origin}${prefix}/slippy/${encodeURIComponent(id)}/{z}/{x}/{y}?format=IMAGERY`;

const style = (ctx: Ctx, prefix: string, ids: string[]) => {
	const out: {
		version: number;
		sources: Record<string, unknown>;
		layers: unknown[];
	} = { version: 8, sources: {}, layers: [] };
	for (const id of ids) {
		const config = lookup(id) as Config;
		const box = config.bounds;
		out.sources[id] = {
			type: "raster",
			tiles: [tileUrl(ctx, prefix, id)],
			tileSize: config.slippyExt.effectiveResolution,
			minzoom: config.slippyExt.minZoom,
			maxzoom: config.slippyExt.maxZoom,
			bounds: [
				box.southWest.lng,
				box.southWest.lat,
				box.northEast.lng,
				box.northEast.lat,
			],
			attribution: config.attribution,
		};
		out.layers.push({ id: `${id}-layer`, type: "raster", source: id });
	}
	return out;
};

const tiles2 = (name: string, prefix: string): Service => ({
	name,
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (ctx.method === "PUT" && path === "/source/encode") {
			const body = await ctx.body();
			const id = typeof body === "string" ? body : body?.sourceId;
			if (typeof id !== "string" || !idPattern.test(id)) return badRequest("SourceService:InvalidSource");
			if (!lookup(id)) return notFound();
			return json(`s1.${Buffer.from(id).toString("base64url")}`);
		}
		if (ctx.method === "GET" && path === "/source/config")
			return json(pick(Object.keys(enabled())).successful);
		if (ctx.method === "GET" && path === "/source/config2")
			return json(pick(Object.keys(enabled())));
		if (
			ctx.method === "PUT" &&
			(path === "/source/config" || path === "/source/config2")
		) {
			const body = await ctx.body();
			const requested = Array.isArray(body?.sources) ? body.sources : [];
			if (requested.some((source: unknown) => typeof source !== "string"))
				return badRequest("SourceService:InvalidSources");
			const result = pick(requested);
			return json(path === "/source/config" ? result.successful : result);
		}
		if (ctx.method !== "GET") return undefined;

		const config = /^\/source\/config\/([^/]+)$/.exec(path);
		if (config) {
			const found = lookup(decodeURIComponent(config[1]));
			return found ? json(found) : notFound();
		}

		if (path === "/slippy/style.json") {
			const ids = ctx.url.searchParams.getAll("source");
			if (ids.some((id) => !lookup(id))) return notFound();
			return json(style(ctx, prefix, ids));
		}

		const slippy = /^\/slippy\/([^/]+)\/(.+)$/.exec(path);
		if (!slippy) return undefined;
		const id = decodeURIComponent(slippy[1]);
		const source = lookup(id) as Config | undefined;
		if (!source) return notFound();
		const rest = slippy[2];
		const upstream = upstreams.get(decodedId(id));

		if (rest === "tiles2-metadata.json")
			return json({
				sourceId: id,
				title: source.title,
				bounds: source.bounds,
				...source.slippyExt,
			});
		if (rest === "layer.json") {
			const format = ctx.url.searchParams.get("format");
			if (format !== "CESIUM_QUANTIZED_MESH" || !upstream?.terrain)
				return notFound("SourceService:FormatNotSupported");
			const box = source.bounds;
			const layout = ctx.url.searchParams.get("layout") ?? "TMS";
			return json({
				tilejson: "2.1.0",
				format: "quantized-mesh-1.0",
				version: "1.2.0",
				scheme: layout.toLowerCase(),
				tiles: [`${ctx.url.origin}${prefix}/slippy/${encodeURIComponent(id)}/{z}/{x}/{y}?format=CESIUM_QUANTIZED_MESH`],
				minzoom: source.slippyExt.minZoom,
				maxzoom: source.slippyExt.maxZoom,
				bounds: [box.southWest.lng, box.southWest.lat, box.northEast.lng, box.northEast.lat],
			});
		}

		const tile = /^(\d+)\/(\d+)\/(\d+)(?:\.png)?$/.exec(rest);
		if (!tile) return undefined;
		const [z, x, y] = [Number(tile[1]), Number(tile[2]), Number(tile[3])];
		const format = ctx.url.searchParams.get("format") ?? "IMAGERY";
		if (format !== (upstream?.terrain ? "CESIUM_QUANTIZED_MESH" : "IMAGERY"))
			return notFound("SourceService:FormatNotSupported");
		if (z > source.slippyExt.maxZoom || x >= 2 ** z || y >= 2 ** z)
			return badRequest("SourceService:InvalidTile");
		if (upstream) {
			const target = upstream.tiles
				.replace("{z}", String(z))
				.replace("{x}", String(x))
				.replace("{y}", String(y));
			const remote = await fetch(target, { headers: upstream.headers }).catch(
				() => undefined,
			);
			if (!remote?.ok)
				return json(
					{ errorCode: "NOT_FOUND", errorName: "SourceService:TileNotFound" },
					{ status: 404 },
				);
			return new Response(remote.body, {
				headers: {
					"content-type": remote.headers.get("content-type") ?? "image/png",
					"cache-control": "public, max-age=3600",
				},
			});
		}
		return new Response(gridTile(z, x, y), {
			headers: {
				"content-type": "image/png",
				"cache-control": "public, max-age=86400",
			},
		});
	},
});

export default tiles2("tiles2", "/gotham/api/tiles2");

export const tiles2Api = tiles2("tiles2-api", "/tiles2/api");

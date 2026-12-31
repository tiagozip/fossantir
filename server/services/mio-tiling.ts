import {
	blankTile,
	coordinateOf,
	encodeTileBatch,
	parseExtent,
	rasterFor,
	slippyTile,
	sourceTile,
	worldExtent,
} from "../lib/media-tiles";
import { readTokenDenied } from "../lib/media-tokens";
import { type Ctx, json, type Service } from "../router";
import { mediaItems, mediaSets, metadataFor } from "./mio";

const hints = new Map<string, unknown[]>();

const geoExtentOf = (metadata: Record<string, unknown>) => {
	const imagery = metadata.imagery as Record<string, unknown> | undefined;
	const tiled = metadata.tiledFormat as Record<string, unknown> | undefined;
	const geo = (imagery?.geo ?? tiled?.geo) as
		| Record<string, unknown>
		| undefined;
	return parseExtent(geo?.extent);
};

export default {
	name: "mio-tiling",
	prefix: "/mio-tiling/api",
	handle: async ({ req, url, path, method, body }: Ctx) => {
		const route = path
			.slice("/mio-tiling/api".length)
			.match(
				/^\/media-set-tiling\/([^/]+)\/items\/([^/]+)\/(tile\/\d+\/\d+\/\d+|tile-batch|tile-hint)\/?$/,
			);
		if (!route) return undefined;
		const operation = route[3];
		if (
			(operation.startsWith("tile/") && method !== "GET") ||
			(operation === "tile-batch" && method !== "PUT") ||
			(operation === "tile-hint" && method !== "POST")
		)
			return undefined;
		const mediaSetRid = decodeURIComponent(route[1]);
		const mediaItemRid = decodeURIComponent(route[2]);
		if (!mediaSets.has(mediaSetRid))
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "MioTilingService:MediaSetNotFound",
				},
				{ status: 404 },
			);
		const item = mediaItems.get(mediaSetRid)?.get(mediaItemRid);
		if (!item)
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "MioTilingService:MediaItemNotFound",
				},
				{ status: 404 },
			);

		const denied = readTokenDenied(
			req,
			mediaSetRid,
			mediaItemRid,
			"MioTilingService:InvalidReadToken",
		);
		if (denied) return denied;

		const scheme = url.searchParams.get("tilingScheme") ?? "SLIPPY";
		const entry = rasterFor(`${mediaSetRid}/${mediaItemRid}`, item.bytes);
		const extent = entry
			? (geoExtentOf(metadataFor(item)) ?? worldExtent)
			: undefined;
		const render = (zoom: number, x: number, y: number) => {
			if (!entry) return undefined;
			if (scheme === "SOURCE" || scheme === "PIXEL")
				return sourceTile(entry, zoom, x, y);
			return slippyTile(entry, extent ?? worldExtent, zoom, x, y);
		};

		if (operation.startsWith("tile/")) {
			const [zoom, x, y] = operation.split("/").slice(1).map(Number);
			return new Response(render(zoom, x, y) ?? blankTile(), {
				headers: { "content-type": "image/png" },
			});
		}
		const coordinates = await body();
		if (!Array.isArray(coordinates))
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "MioTilingService:InvalidCoordinates",
				},
				{ status: 400 },
			);
		if (operation === "tile-hint") {
			hints.set(`${mediaSetRid}/${mediaItemRid}`, coordinates);
			return new Response(null, { status: 204 });
		}
		const parts: {
			zoom: number;
			x: number;
			y: number;
			bytes: Uint8Array;
		}[] = [];
		for (const raw of coordinates) {
			const coordinate = coordinateOf(raw);
			if (!coordinate) continue;
			const bytes = render(coordinate.zoom, coordinate.x, coordinate.y);
			if (!bytes) continue;
			parts.push({ ...coordinate, bytes });
		}
		return new Response(encodeTileBatch(parts), {
			headers: { "content-type": "application/octet-stream" },
		});
	},
} satisfies Service;

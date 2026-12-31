import { pg } from "../db";
import { mediaItems } from "../services/mio";
import { can } from "./authz";
import type { CurrentUser } from "./current-user";
import { crop, decodeRaster, encodePng, resample } from "./raster";

export type ThumbnailSource = { property: string; mediaSetRid: string; mediaItemRid: string };

const rasterTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]);
const size = 32;

export const thumbnailSource = async (row: Record<string, string> | null | undefined, userId: string): Promise<ThumbnailSource | undefined> => {
	if (!row) return undefined;
	for (const [property, cell] of Object.entries(row)) {
		if (typeof cell !== "string" || !cell.startsWith("mediaset:")) continue;
		const rest = cell.slice("mediaset:".length);
		const split = rest.indexOf("/");
		if (split < 1) continue;
		const mediaSetRid = rest.slice(0, split);
		const mediaItemRid = rest.slice(split + 1);
		const item = mediaItems.get(mediaSetRid)?.get(mediaItemRid);
		if (!item || !rasterTypes.has(item.mimeType)) continue;
		if (!(await can(userId, mediaSetRid, "mio:read-media-set"))) continue;
		return { property, mediaSetRid, mediaItemRid };
	}
	return undefined;
};

export const thumbnailPng = (source: ThumbnailSource) => {
	const item = mediaItems.get(source.mediaSetRid)?.get(source.mediaItemRid);
	if (!item) return undefined;
	const raster = decodeRaster(new Uint8Array(item.bytes));
	if (!raster) return undefined;
	const edge = Math.min(raster.width, raster.height);
	const square = crop(raster, Math.floor((raster.width - edge) / 2), Math.floor((raster.height - edge) / 2), edge, edge);
	const fitted = square.width === size ? square : resample(square, size, size);
	return encodePng(fitted.rgba, fitted.width, fitted.height);
};

const gone = () => new Response(JSON.stringify({ errorCode: "NOT_FOUND", errorName: "Gotham:ThumbnailNotFound", parameters: {} }), { status: 404, headers: { "content-type": "application/json" } });

export const inboxThumbnail = async (me: CurrentUser, id: string) => {
	const [found] = (await pg`select data from gotham_items where kind = 'inboxmessages' and id = ${id} and created_by = ${me.id}`) as { data: Record<string, unknown> }[];
	const recorded = found?.data.thumbnail as { property?: unknown } | undefined;
	if (!found || typeof recorded?.property !== "string") return gone();
	const rows = [found.data.after, found.data.before] as (Record<string, string> | null)[];
	const source = await thumbnailSource(rows.find((row) => row?.[recorded.property as string]) ?? null, me.id);
	const png = source && source.property === recorded.property ? thumbnailPng(source) : undefined;
	if (!png) return gone();
	return new Response(png, { headers: { "content-type": "image/png", "cache-control": "private, no-cache", "x-content-type-options": "nosniff" } });
};

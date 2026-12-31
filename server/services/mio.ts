import { createDecipheriv } from "node:crypto";
import { kvGet, kvSet, migrate, pg, transaction as databaseTransaction } from "../db";
import { can } from "../lib/authz";
import { currentUser } from "../lib/current-user";
import { extractDocumentFields } from "../lib/document-intelligence";
import { extractImageText } from "../lib/image-ocr";
import {
	inferSchema,
	mediaMetadata,
	mimeTypeFor,
	validInputFormats,
} from "../lib/media-schema";
import {
	blankTile,
	dropRaster,
	maxLevelFor,
	rasterFor,
	sourceTile,
} from "../lib/media-tiles";
import { issueReadToken, readTokenDenied, readTokenValid } from "../lib/media-tokens";
import {
	binarize,
	crop,
	encodePng,
	fitWithin,
	decodeRaster,
	grayscale,
	rasterFormat,
	resample,
	rotate,
} from "../lib/raster";
import { byRid, me, now, resources, scheduleFlush } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import proxiedMultipartUpload from "./proxied-multipart-upload";

type MediaItem = {
	mediaItemRid: string;
	path: string;
	mimeType: string;
	originallyUploadedFileMimeType?: string;
	mediaSchema?: Record<string, unknown>;
	createdAt: string;
	createdBy: string;
	bytes: ArrayBuffer;
};
type StoredItem = Omit<MediaItem, "bytes"> & { mediaSetRid?: string } & (
	| { data: string; base64?: string }
	| { data?: never; base64: string }
);
type StreamingManifest = { mediaItemRid: string; mediaItemPath: string; mimeType: string; segments: Record<string, string>; thumbnails: Record<string, string>; segmentMetadata?: Record<string, { startTimestampMs: number; endTimestampMs: number; trackType: string; segmentKind: string }> };
const streaming = new Map<string, StreamingManifest>();
for (const row of (await pg`select key, value from kv where namespace = 'mio-streaming'`) as { key: string; value: StreamingManifest }[]) streaming.set(row.key, row.value);
const encodeItem = ({ bytes, ...item }: MediaItem) => ({
	...item,
	data: Buffer.from(bytes).toString("base64"),
});
const decodeItem = ({ data, base64, mediaSetRid, ...item }: StoredItem): MediaItem => ({
	...item,
	bytes: Uint8Array.from(Buffer.from(data ?? base64, "base64")).buffer,
});
const persistItem = (rid: string, item: MediaItem) => {
	const stored = encodeItem(item);
	return kvSet("mio-items", `${rid}/${item.mediaItemRid}`, {
		...stored,
		mediaSetRid: rid,
		base64: stored.data,
	});
};
const deleteItem = (rid: string, id: string) =>
	pg`delete from kv where namespace = 'mio-items' and key = ${`${rid}/${id}`}`;
type MediaSet = {
	mediaSetRid: string;
	defaultBranchName: string;
	name: string;
	mediaSchema: Record<string, unknown>;
	transactionPolicy: Record<string, unknown>;
	additionalAllowedInputSchemas: unknown[];
	accessPatterns: Record<string, unknown>;
	pathPolicy: Record<string, unknown>;
	mediaStoreConfig: Record<string, unknown>;
	parentRid: string;
	branches?: Record<string, MediaBranch>;
	views?: MediaView[];
	retention?: Record<string, unknown> | null;
	staging?: boolean;
};
type MediaBranch = {
	branchName: string;
	branchRid: string;
	mediaSetRid: string;
	viewRid: string;
	history: string[];
	createdAt: string;
	createdBy: string;
};
type MediaView = {
	viewRid: string;
	mediaSetRid: string;
	createdAt: string;
	provenanceDependencies?: unknown[];
};
const sets = new Map<string, MediaSet>();
const items = new Map<string, Map<string, MediaItem>>();

for (const row of (await pg`select key, value from kv where namespace = 'mio'`) as {
	key: string;
	value: MediaSet;
}[]) {
	sets.set(row.key, row.value);
	items.set(row.key, new Map());
}
for (const row of (await pg`select key, value from kv where namespace = 'mio-items'`) as {
	key: string;
	value: StoredItem;
}[]) {
	const rid = row.value.mediaSetRid ?? row.key.slice(0, row.key.lastIndexOf("/"));
	if (rid === "temporary" && !items.has(rid)) items.set(rid, new Map());
	items.get(rid)?.set(row.value.mediaItemRid, decodeItem(row.value));
}
type Upload = { rid: string; path: string; itemRid: string; transactionId?: string; multipart?: boolean; completed?: boolean; proxied?: boolean };
const uploads = new Map<string, Upload>();
const uploadParts = new Map<string, Map<number, { data: string; etag: string }>>();
for (const row of (await pg`select key, value from kv where namespace = 'mio-uploads'`) as {
	key: string;
	value: Upload;
}[]) uploads.set(row.key, row.value);
for (const row of (await pg`select key, value from kv where namespace = 'mio-upload-parts'`) as {
	key: string;
	value: { token: string; partId: number; data: string; etag: string };
}[]) {
	uploadParts.set(row.value.token, uploadParts.get(row.value.token) ?? new Map());
	uploadParts.get(row.value.token)?.set(row.value.partId, row.value);
}
const transactions = new Map<
	string,
	{
		mediaSetRid: string;
		transactionId: string;
		status: string;
		pending: Map<string, MediaItem>;
		pendingDeletions: Set<string>;
		branchName: string;
		mode: unknown;
	}
>();
const persistTransaction = (id: string) => {
	const value = transactions.get(id);
	if (!value) return;
	return kvSet("mio-transactions", id, {
		...value,
		pending: [...value.pending.values()].map(encodeItem),
		pendingDeletions: [...value.pendingDeletions],
	});
};
for (const row of (await pg`select key, value from kv where namespace = 'mio-transactions'`) as {
	key: string;
	value: Omit<NonNullable<ReturnType<typeof transactions.get>>, "pending" | "pendingDeletions"> & {
		pending: StoredItem[];
		pendingDeletions: string[];
	};
}[]) {
	transactions.set(row.key, {
		...row.value,
		pending: new Map(row.value.pending.map((item) => [item.mediaItemRid, decodeItem(item)])),
		pendingDeletions: new Set(row.value.pendingDeletions),
	});
}
const missing = (thing: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: `MediaSetService:${thing}NotFound`,
		},
		{ status: 404 },
	);
const tokenUsage = { promptTokens: 0, completionTokens: 0, maxTokens: 0 };
type DocumentExtraction = { pages: Record<string, { text: string; blocks: ReturnType<typeof textBlock>[] }> };
const extractionKey = (setRid: string, item: MediaItem) =>
	`${setRid}/${item.mediaItemRid}/${new Bun.CryptoHasher("sha256").update(item.bytes).digest("hex")}`;
const extractedPage = async (setRid: string, item: MediaItem, page: number) =>
	(await kvGet<DocumentExtraction>("mio-document-extractions", extractionKey(setRid, item)))?.pages[String(page)];
const saveExtractedPage = async (
	setRid: string,
	item: MediaItem,
	page: number,
	text: string,
	blocks: ReturnType<typeof textBlock>[],
) => {
	const key = extractionKey(setRid, item);
	const state = (await kvGet<DocumentExtraction>("mio-document-extractions", key)) ?? { pages: {} };
	state.pages[String(page)] = { text, blocks };
	await kvSet("mio-document-extractions", key, state);
	return state.pages[String(page)];
};
const printableText = (item: MediaItem, page: number) => {
	const decoded = new TextDecoder().decode(item.bytes);
	const cleaned = decoded
		.replace(/[^\P{Cc}\t\n\r]+/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
	if (cleaned && /[A-Za-z0-9]/.test(cleaned)) return cleaned.slice(0, 4000);
	return `${item.path} page ${page}: local document text is available for extraction in fossantir.`;
};
const textBlock = (item: MediaItem, page: number, id = "block-1", text = printableText(item, page)) => ({
	id,
	page,
	blockType: "LAYOUT_TEXT",
	confidence: 1,
	geometry: {
		type: "boundingBox",
		boundingBox: { left: 48, top: 72, width: 520, height: 96 },
	},
	text: { type: "text", text },
	languages: ["en"],
});
const documentText = (item: MediaItem, page: number) => {
	if (!item.mimeType.startsWith("text/")) return undefined;
	return new TextDecoder().decode(item.bytes).split("\f")[page];
};
const documentExtraction = async (item: MediaItem, page: number) => {
	const text = documentText(item, page);
	if (text !== undefined) return { text, blocks: [textBlock(item, page, "block-1", text)] };
	const raster = page === 0 ? imageOf(item) : undefined;
	if (!raster || !(process.env.FOSSANTIR_TESSERACT || Bun.which("tesseract"))) return undefined;
	return extractImageText(raster, ["eng"]);
};
export const mediaItemText = async (item: MediaItem) => {
	if (item.mimeType.startsWith("text/"))
		return new TextDecoder().decode(item.bytes).split("\f").join("\n");
	return (await documentExtraction(item, 0))?.text;
};
const textResponse = (text: string) =>
	new Response(text, { headers: { "content-type": "text/plain" } });
const binaryJson = (value: unknown) =>
	new Response(JSON.stringify(value), {
		headers: { "content-type": "application/json" },
	});
const metadataCache = new Map<string, Record<string, unknown>>();
const metadataFor = (item: MediaItem) => {
	const cached = metadataCache.get(item.mediaItemRid);
	if (cached) return cached;
	const value = mediaMetadata(
		item.path,
		item.mimeType,
		new Uint8Array(item.bytes),
	);
	const inner = value[value.type as string] as Record<string, unknown>;
	if (inner) inner.sizeBytes = item.bytes.byteLength;
	if (metadataCache.size > 512) metadataCache.clear();
	metadataCache.set(item.mediaItemRid, value);
	return value;
};
const png = (bytes: Uint8Array) =>
	new Response(bytes, {
		headers: {
			"content-type": "image/png",
			"x-content-type-options": "nosniff",
		},
	});
const imageOf = (item: MediaItem) =>
	decodeRaster(new Uint8Array(item.bytes));
const documentThumbnail = (item: MediaItem) => {
	const width = 192;
	const height = 248;
	const rgba = new Uint8Array(width * height * 4);
	for (let index = 0; index < width * height; index++)
		rgba.set([255, 255, 255, 255], index * 4);
	const paint = (
		left: number,
		top: number,
		spanWidth: number,
		spanHeight: number,
		color: number[],
	) => {
		for (let row = top; row < Math.min(height, top + spanHeight); row++)
			for (let column = left; column < Math.min(width, left + spanWidth); column++)
				rgba.set(color, (row * width + column) * 4);
	};
	paint(0, 0, width, 1, [190, 200, 212, 255]);
	paint(0, height - 1, width, 1, [190, 200, 212, 255]);
	paint(0, 0, 1, height, [190, 200, 212, 255]);
	paint(width - 1, 0, 1, height, [190, 200, 212, 255]);
	const words = printableText(item, 0).split(/\s+/).filter(Boolean);
	let row = 24;
	let column = 18;
	for (const word of words) {
		const span = Math.min(120, Math.max(8, word.length * 5));
		if (column + span > width - 18) {
			column = 18;
			row += 14;
		}
		if (row > height - 24) break;
		paint(column, row, span, 6, [96, 110, 128, 255]);
		column += span + 6;
	}
	return encodePng(rgba, width, height);
};
const renderedImage = (item: MediaItem, width: number, height: number) => {
	const raster = imageOf(item);
	if (!raster) return undefined;
	const fitted = fitWithin(raster, width, height);
	return encodePng(fitted.rgba, fitted.width, fitted.height);
};
const applyImageOperations = (
	item: MediaItem,
	operations: Record<string, unknown>[],
) => {
	try {
		return runImageOperations(item, operations);
	} catch (error) {
		if (error instanceof RangeError) return undefined;
		throw error;
	}
};
const runImageOperations = (
	item: MediaItem,
	operations: Record<string, unknown>[],
) => {
	let raster = imageOf(item);
	if (!raster) return undefined;
	for (const operation of operations) {
		const type = operation?.type as string | undefined;
		const options = (operation?.[type ?? ""] ?? {}) as Record<string, number>;
		if (type === "resize") {
			const width = Number(options.width ?? 0);
			const height = Number(options.height ?? 0);
			const targetWidth =
				width > 0
					? width
					: Math.max(1, Math.round((height / raster.height) * raster.width));
			const targetHeight =
				height > 0
					? height
					: Math.max(1, Math.round((width / raster.width) * raster.height));
			raster = resample(raster, targetWidth, targetHeight);
			continue;
		}
		if (type === "resizeToFitBoundingBox" || type === "scaledToFit") {
			raster = fitWithin(
				raster,
				Number(options.width ?? raster.width),
				Number(options.height ?? raster.height),
			);
			continue;
		}
		if (type === "thumbnail") {
			raster = fitWithin(
				raster,
				Number(options.width ?? 256),
				Number(options.height ?? 256),
			);
			continue;
		}
		if (type === "scaleFactor") {
			const factor = Number(options.factor ?? options.scale ?? 1) || 1;
			raster = resample(
				raster,
				Math.max(1, Math.round(raster.width * factor)),
				Math.max(1, Math.round(raster.height * factor)),
			);
			continue;
		}
		if (type === "crop" || type === "cropToFill") {
			raster = crop(
				raster,
				Math.max(0, Number(options.xOffset ?? options.x ?? 0)),
				Math.max(0, Number(options.yOffset ?? options.y ?? 0)),
				Number(options.width ?? raster.width),
				Number(options.height ?? raster.height),
			);
			continue;
		}
		if (type === "rotate") {
			const angle = String(
				(options as unknown as Record<string, unknown>).angle ?? "",
			).match(/\d+/);
			raster = rotate(raster, angle ? Number(angle[0]) : 90);
			continue;
		}
		if (type === "grayscale") {
			raster = grayscale(raster);
			continue;
		}
		if (type === "binarize") {
			raster = binarize(raster);
			continue;
		}
		if (type === "tile") {
			const entry = rasterFor(`transform:${item.mediaItemRid}`, item.bytes);
			if (!entry) return undefined;
			return (
				sourceTile(
					entry,
					Number(options.zoom ?? 0),
					Number(options.x ?? 0),
					Number(options.y ?? 0),
				) ?? blankTile()
			);
		}
	}
	return encodePng(raster.rgba, raster.width, raster.height);
};

const streamSegments = (manifest: StreamingManifest) =>
	Object.keys(manifest.segments).map((segmentId) => ({
		segmentId,
		...(Object.hasOwn(manifest.segmentMetadata ?? {}, segmentId) ? manifest.segmentMetadata?.[segmentId] : undefined),
	})).sort((a, b) => (a.startTimestampMs ?? 0) - (b.startTimestampMs ?? 0) || a.segmentId.localeCompare(b.segmentId));

const streamState = (manifest: StreamingManifest | undefined) => {
	if (!manifest) return { streamState: "NOT_FOUND" };
	const timed = streamSegments(manifest).filter((segment) => segment.startTimestampMs !== undefined && segment.segmentKind !== "INIT");
	const first = timed[0]?.startTimestampMs;
	const last = timed.reduce<number | undefined>((max, segment) => Math.max(max ?? Number.NEGATIVE_INFINITY, segment.endTimestampMs ?? Number.NEGATIVE_INFINITY), undefined);
	return {
		streamState: last !== undefined && Date.now() - last < 120_000 ? "ACTIVE" : "INACTIVE",
		firstSegmentTimestampMs: first,
		lastSegmentTimestampMs: last,
	};
};

const streamPage = <T>(entries: T[], params: URLSearchParams) => {
	const offset = Math.max(0, Math.trunc(Number(params.get("pageToken"))) || 0);
	const size = Math.max(1, Math.min(500, Math.trunc(Number(params.get("pageSize"))) || 100));
	return { values: entries.slice(offset, offset + size), nextPageToken: offset + size < entries.length ? String(offset + size) : null };
};

export { items as mediaItems, metadataFor, sets as mediaSets };

export default {
	name: "mio",
	prefix: "/mio/api",
	async handle(ctx: Ctx) {
		const { req, url, path, method, body } = ctx;
		const parts = path
			.slice("/mio/api".length)
			.split("/")
			.filter(Boolean)
			.map(decodeURIComponent);
		const [kind, rid, action, itemRid, detail] = parts;
		if (kind === "streaming-video-set" && rid) {
			const getManifest = (id: string) => items.get(rid)?.has(id) ? kvGet<StreamingManifest>("mio-streaming", `${rid}/${id}`) : undefined;
			if (!sets.has(rid)) return missing("MediaSet");
			if (method === "PUT" && action === "items-activity" && parts.length === 3) {
				const payload = await body();
				const ids: unknown = Array.isArray(payload) ? payload : payload?.mediaItemRids;
				if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) return json({ errorName: "Default:InvalidArgument" }, 400);
				return json(Object.fromEntries(await Promise.all(ids.map(async (id) => [id, streamState(await getManifest(id))]))));
			}
			if (method !== "GET" || action !== "items" || !itemRid || parts.length !== 5 || !["state", "coverage", "segments", "segment-index"].includes(detail)) return undefined;
			const denied = readTokenDenied(req, rid, itemRid, "MediaSetService:InvalidReadToken");
			if (denied) return denied;
			const manifest = await getManifest(itemRid);
			if (detail === "state") return json(streamState(manifest));
			if (!manifest) return missing("MediaItem");
			const params = url.searchParams;
			const from = Number(params.get("fromTimestampMs") ?? Number.NEGATIVE_INFINITY);
			const to = Number(params.get("toTimestampMs") ?? Number.POSITIVE_INFINITY);
			if (Number.isNaN(from) || Number.isNaN(to) || from > to) return json({ errorName: "Default:InvalidArgument" }, 400);
			const segments = streamSegments(manifest);
			if (detail === "coverage") {
				const spans: { startTimestampMs: number; endTimestampMs: number }[] = [];
				for (const segment of segments) {
					if (segment.segmentKind === "INIT" || segment.startTimestampMs === undefined || segment.endTimestampMs === undefined) continue;
					const startTimestampMs = Math.max(segment.startTimestampMs, from);
					const endTimestampMs = Math.min(segment.endTimestampMs, to);
					if (startTimestampMs >= endTimestampMs) continue;
					const last = spans.at(-1);
					if (last && last.endTimestampMs >= startTimestampMs) last.endTimestampMs = Math.max(last.endTimestampMs, endTimestampMs);
					else spans.push({ startTimestampMs, endTimestampMs });
				}
				const { values, nextPageToken } = streamPage(spans, params);
				return json({ spans: values, nextPageToken });
			}
			const trackType = params.get("trackType");
			const segmentKind = params.get("segmentKind");
			const selected = segments.filter((segment) => (!trackType || segment.trackType === trackType) && (!segmentKind || segment.segmentKind === segmentKind) && (segment.endTimestampMs ?? Number.POSITIVE_INFINITY) >= from && (segment.startTimestampMs ?? Number.NEGATIVE_INFINITY) <= to);
			if (params.get("sortOrder") === "DESCENDING") selected.reverse();
			const { values, nextPageToken } = streamPage(selected, params);
			if (detail === "segment-index") return json({ segments: values, nextPageToken });
			const inits = params.get("includeMatchingInits") === "true" ? segments.filter((segment) => segment.segmentKind === "INIT" && values.some((value) => value.trackType === segment.trackType) && !values.includes(segment)) : [];
			return json({ segments: [...inits, ...values].map((segment) => ({ ...segment, url: `${url.origin}/mio/api/media-set/${encodeURIComponent(rid)}/items/${encodeURIComponent(itemRid)}/streaming-segments/${encodeURIComponent(segment.segmentId)}?readToken=${encodeURIComponent(issueReadToken(rid, itemRid, currentUser().id, 3600))}` })), nextPageToken });
		}
		if (kind === "uploads" && rid === "proxied") {
			const token = req.headers.get("uploadtoken") ?? "";
			const upload = uploads.get(token);
			if (!upload?.multipart || upload.proxied) {
				const response = await proxiedMultipartUpload.handle(ctx);
				if (upload?.proxied && response && action === "complete" && [404, 409].includes(response.status)) {
					const error = await response.clone().json();
					if (["MediaSetService:PartNotFound", "MediaSetService:PartEtagMismatch"].includes(error.errorName))
						return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidUploadPart" }, { status: 400 });
				}
				return response;
			}
			if (action === "parts" && method === "PUT") {
				const partId = Number(itemRid);
				if (!Number.isInteger(partId) || partId < 1 || partId > 10000 || upload.completed) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidUploadPart" }, { status: 400 });
				const bytes = new Uint8Array(await req.arrayBuffer());
				const etag = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
				const part = { data: Buffer.from(bytes).toString("base64"), etag };
				uploadParts.set(token, uploadParts.get(token) ?? new Map());
				uploadParts.get(token)?.set(partId, part);
				await kvSet("mio-upload-parts", `${token}/${partId}`, { token, partId, ...part });
				return json({ etag });
			}
			if (action === "complete" && method === "POST") {
				const input = await body();
				const expected = Object.entries(input?.parts ?? {});
				const actual = uploadParts.get(token);
				if (!expected.length || expected.some(([id, etag]) => actual?.get(Number(id))?.etag !== etag)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidUploadPart" }, { status: 400 });
				upload.completed = true;
				await kvSet("mio-uploads", token, { ...upload, partIds: expected.map(([id]) => Number(id)).sort((a, b) => a - b) });
				return new Response(null, { status: 204 });
			}
			return undefined;
		}
		if (
			kind === "media-schema" &&
			rid === "valid-input-formats" &&
			method === "POST"
		) {
			const schema = await body();
			if (!schema || typeof schema.type !== "string")
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MediaSchemaService:InvalidMediaSchema",
					},
					{ status: 400 },
				);
			return json(validInputFormats(schema));
		}
		if (kind === "document-set") {
			const collection = rid ? items.get(rid) : undefined;
			const cachedItem = collection?.get(itemRid ?? "");
			if (!rid || !collection) return missing("MediaSet");
			if (!cachedItem) return missing("MediaItem");
			if (action !== "items") return undefined;
			const stored = await kvGet<StoredItem>("mio-items", `${rid}/${cachedItem.mediaItemRid}`);
			const item = stored ? decodeItem(stored) : cachedItem;
			if (detail === "preview" && method === "GET")
				return new Response(item.bytes, {
					headers: {
						"content-type": item.mimeType,
						"x-content-type-options": "nosniff",
						"content-security-policy": "default-src 'none'; sandbox",
					},
				});
			if (detail === "thumbnail" && method === "GET")
				return png(renderedImage(item, 256, 256) ?? documentThumbnail(item));
			if (detail === "ocr-on-pages" && method === "PUT") {
				const start = Number(parts[5]);
				const end = Number(parts[7]);
				if (parts[6] !== "to" || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end - start > 100)
					return json({ errorName: "BinaryDocumentSetService:InvalidPageRange" }, 400);
				for (let page = start; page < end; page++) {
					const output = await documentExtraction(item, page);
					if (!output) return json({ errorName: "BinaryDocumentSetService:UnsupportedDocument" }, 415);
					await saveExtractedPage(rid, item, page, output.text, output.blocks);
				}
				return new Response(null, { status: 204 });
			}
			if (detail === "page") {
				const page = Number(parts[5]);
				const operation = parts[6];
				if (!Number.isInteger(page) || page < 0)
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "BinaryDocumentSetService:InvalidPage",
						},
						{ status: 400 },
					);
				if (operation === "text" && method === "GET") {
					const extracted = await extractedPage(rid, item, page);
					const text = extracted?.text ?? documentText(item, page);
					if (text === undefined) return json({ errorName: "BinaryDocumentSetService:TextNotAvailable" }, 404);
					return textResponse(text);
				}
				if (operation === "ocr" && method === "PUT") {
					const output = await documentExtraction(item, page);
					if (!output) return json({ errorName: "BinaryDocumentSetService:UnsupportedDocument" }, 415);
					await saveExtractedPage(rid, item, page, output.text, output.blocks);
					return textResponse(output.text);
				}
				if (operation === "layout-aware-extract" && method === "PUT") {
					const output = await documentExtraction(item, page);
					if (!output) return json({ errorName: "BinaryDocumentSetService:UnsupportedDocument" }, 415);
					const extracted = await saveExtractedPage(rid, item, page, output.text, output.blocks);
					return binaryJson({ pages: [extracted.blocks] });
				}
			}
			if (detail === "v2" && method === "PUT") {
				const operation = parts[5];
				const input = await body();
				const start = Number(
					input?.pageRange?.startPageInclusive ?? input?.startPageInclusive ?? 0,
				);
				const end = Number(
					input?.pageRange?.endPageExclusive ?? input?.endPageExclusive ?? start + 1,
				);
				if (
					!Number.isInteger(start) ||
					!Number.isInteger(end) ||
					start < 0 ||
					end <= start ||
					end - start > 100
				)
					return json({ errorName: "BinaryDocumentSetService:InvalidPageRange" }, 400);
				const pageNumbers = Array.from(
					{ length: end - start },
					(_, index) => start + index,
				);
				if (operation === "text") {
					const pages = await Promise.all(pageNumbers.map(async (page) => ({
						page,
						text: (await extractedPage(rid, item, page))?.text ?? documentText(item, page),
					})));
					if (pages.some((page) => page.text === undefined)) return json({ errorName: "BinaryDocumentSetService:TextNotAvailable" }, 404);
					return binaryJson({ pages: pages.map(({ page, text }) => ({ page, text: { type: "text", text } })) });
				}
				if (operation === "layout") {
					const pages = await Promise.all(pageNumbers.map(async (page) => {
						const extracted = await extractedPage(rid, item, page);
						const text = documentText(item, page);
						return extracted?.blocks ?? (text === undefined ? undefined : [textBlock(item, page, "block-1", text)]);
					}));
					if (pages.some((page) => !page)) return json({ errorName: "BinaryDocumentSetService:TextNotAvailable" }, 404);
					return binaryJson({ pages });
				}
			}
			return undefined;
		}
		if (kind !== "media-set" && kind !== "image-set") return undefined;
		if (kind === "media-set" && rid === "create-media-set-in-service-project" && method === "POST") {
			const input = await body();
			const parentRid = input?.parentRid ?? input?.projectRid ?? "ri.compass.main.folder.root";
			if (!parentRid || !byRid(parentRid)) return missing("Project");
			return this.handle({ req, url, path: "/mio/api/media-set", method, body: async () => ({ ...input, parentRid }) });
		}
		if (kind === "media-set" && rid === "upload-temporary-media-item" && method === "PUT") {
			const path = url.searchParams.get("mediaItemPath");
			if (!path) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:MissingMediaItemPath" }, { status: 400 });
			const id = url.searchParams.get("mediaItemRid") ?? `ri.mio.main.media-item.${crypto.randomUUID()}`;
			const existing = items.get("temporary")?.get(id);
			if (existing && existing.createdBy !== currentUser().id) return json({ errorCode: "PERMISSION_DENIED", errorName: "MediaSetService:WriteAccessDenied" }, { status: 403 });
			const bytes = await req.arrayBuffer();
			const item: MediaItem = { mediaItemRid: id, path, mimeType: req.headers.get("content-type") ?? "application/octet-stream", createdAt: now(), createdBy: currentUser().id, bytes };
			await persistItem("temporary", item);
			items.set("temporary", items.get("temporary") ?? new Map());
			items.get("temporary")?.set(id, item);
			return json({ mediaItemRid: id });
		}
		if (kind === "media-set" && ["fast-copy-media-item", "fast-copy-transformed-item", "bulk-fast-copy-media-items"].includes(rid ?? "") && method === "POST") {
			const input = await body();
			const destination = url.searchParams.get("destinationMediaSetRid") ?? input?.destinationMediaSetRid ?? input?.targetMediaSetRid ?? input?.mediaSetRid;
			const target = destination ? items.get(destination) : undefined;
			if (!target) return missing("MediaSet");
			if (!await can(currentUser().id, destination, "mio:write-media-set")) return json({ errorCode: "PERMISSION_DENIED", errorName: "MediaSetService:WriteAccessDenied" }, { status: 403 });
			const writeToken = req.headers.get("writetoken");
			if (writeToken && !readTokenValid(writeToken, destination, "*", currentUser().id, "write")) return json({ errorCode: "PERMISSION_DENIED", errorName: "MediaSetService:InvalidWriteToken" }, { status: 403 });
			const transactionId = url.searchParams.get("transactionId");
			const transaction = transactionId ? transactions.get(transactionId) : undefined;
			if (transactionId && (!transaction || transaction.mediaSetRid !== destination || transaction.status !== "OPEN")) return missing("Transaction");
			const entries = rid === "bulk-fast-copy-media-items" ? (Array.isArray(input) ? input : input?.mediaItems ?? []) : [input];
			if (!Array.isArray(entries)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidMediaItems" }, { status: 400 });
			const copied: MediaItem[] = [];
			for (const entry of entries) {
				const sourceSet = entry?.originMediaSetRid ?? entry?.sourceMediaSetRid ?? entry?.mediaSetRid;
				const sourceItem = entry?.originMediaItemRid ?? entry?.sourceMediaItemRid ?? entry?.mediaItemRid;
				const original = items.get(sourceSet)?.get(sourceItem);
				if (!original) return missing("MediaItem");
				const denied = readTokenDenied(req, sourceSet, sourceItem, "MediaSetService:InvalidReadToken");
				if (denied) return denied;
				if (!await can(currentUser().id, sourceSet, "mio:read-media-set")) return json({ errorCode: "PERMISSION_DENIED", errorName: "MediaSetService:InvalidReadToken" }, { status: 403 });
				const mediaItemRid = `ri.mio.main.media-item.${crypto.randomUUID()}`;
				const transformation = entry?.transformation ?? entry?.transformations?.[0]?.transformation;
				const transformed = rid === "fast-copy-transformed-item" && transformation?.image ? applyImageOperations(original, transformation.image.operations ?? []) : undefined;
				if (rid === "fast-copy-transformed-item" && !transformed) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:UnsupportedTransformation" }, { status: 400 });
				const item = { ...original, mediaItemRid, path: entry?.destinationMediaItemPath ?? entry?.mediaItemPath ?? original.path, createdAt: now(), ...(transformed ? { bytes: Uint8Array.from(transformed).buffer, mimeType: "image/png" } : {}) };
				copied.push(item);
			}
			if (transaction) {
				for (const item of copied) transaction.pending.set(item.mediaItemRid, item);
				await persistTransaction(transaction.transactionId);
			} else {
				await databaseTransaction(async () => {
					for (const item of copied) await persistItem(destination, item);
				});
				for (const item of copied) target.set(item.mediaItemRid, item);
			}
			return json(rid === "bulk-fast-copy-media-items" ? { mediaItemRids: copied.map((item) => item.mediaItemRid) } : { mediaItemRid: copied[0]?.mediaItemRid });
		}
		if (kind === "media-set" && !rid && method === "POST") {
			const input = await body();
			if (!input?.name || !input?.mediaSchema || !byRid(input.parentRid)) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MediaSetService:InvalidMediaSet",
					},
					{ status: 400 },
				);
			}
			const mediaSetRid = `ri.mio.main.media-set.${crypto.randomUUID()}`;
			const value: MediaSet = {
				mediaSetRid,
				defaultBranchName: input.defaultBranchName ?? "master",
				name: input.name,
				mediaSchema: input.mediaSchema,
				transactionPolicy: input.transactionPolicy ?? {
					type: "nonTransactional",
					nonTransactional: {},
				},
				additionalAllowedInputSchemas:
					input.additionalAllowedInputSchemas ?? [],
				accessPatterns: input.accessPatterns ?? {},
				pathPolicy: input.pathPolicy ?? {
					type: "pathRequired",
					pathRequired: {},
				},
				mediaStoreConfig: input.mediaStoreConfig ?? {
					type: "native",
					native: {},
				},
				parentRid: input.parentRid,
				staging: input.staging === true,
			};
			const initialView: MediaView = {
				viewRid: `ri.mio.main.view.${crypto.randomUUID()}`,
				mediaSetRid,
				createdAt: now(),
			};
			value.views = [initialView];
			value.branches = {
				[value.defaultBranchName]: {
					branchName: value.defaultBranchName,
					branchRid: `ri.mio.main.branch.${crypto.randomUUID()}`,
					mediaSetRid,
					viewRid: initialView.viewRid,
					history: [initialView.viewRid],
					createdAt: initialView.createdAt,
					createdBy: currentUser().id,
				},
			};
			sets.set(mediaSetRid, value);
			items.set(mediaSetRid, new Map());
			await kvSet("mio", mediaSetRid, value);
			const stamp = now();
			resources.push({
				rid: mediaSetRid,
				name: input.name,
				type: "media-set",
				parent: input.parentRid,
				createdBy: me.id,
				createdAt: stamp,
				updatedAt: stamp,
			});
			scheduleFlush();
			return json(value);
		}
		if (
			kind === "media-set" &&
			rid === "filter-to-attachable-media-references" &&
			method === "POST"
		) {
			const input = await body();
			const references = Array.isArray(input) ? input : input?.mediaReferences;
			if (!Array.isArray(references))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidMediaItems" }, { status: 400 });
			const attachable = [];
			for (const reference of references) {
				const value = reference?.reference?.mediaSetViewItem?.mediaSetViewItem ?? reference;
				if (items.get(value?.mediaSetRid)?.has(value?.mediaItemRid) &&
					await can(currentUser().id, value.mediaSetRid, "mio:read-media-set")) attachable.push(reference);
			}
			return json({ mediaReferences: attachable });
		}
		if (!rid) return undefined;
		if (kind === "media-set" && rid === "read-tokens" && method === "POST") {
			const input = await body();
			const requested = Array.isArray(input)
				? input
				: Array.isArray(input?.mediaItems)
					? input.mediaItems
					: [];
			const tokens: Record<string, Record<string, string>> = {};
			for (const entry of requested) {
				const setRid = entry?.mediaSetRid;
				const itemRid = entry?.mediaItemRid;
				if (typeof setRid !== "string" || typeof itemRid !== "string") continue;
				const item = items.get(setRid)?.get(itemRid);
				if (!item || (setRid === "temporary" && item.createdBy !== currentUser().id)) continue;
				tokens[setRid] ??= {};
				tokens[setRid][itemRid] = issueReadToken(setRid, itemRid);
			}
			return json({ tokens });
		}
		const set = sets.get(rid);
		if (!set) return missing("MediaSet");
		const collection = items.get(rid);
		if (!collection) return missing("MediaSet");
		const writeToken = req.headers.get("writetoken") ?? url.searchParams.get("writeToken");
		if (writeToken !== null && !(action === "items" && detail === "write-access") && !readTokenValid(writeToken, rid, itemRid ?? "*", currentUser().id, "write"))
			return json({ errorCode: "PERMISSION_DENIED", errorName: "MediaSetService:InvalidWriteToken" }, { status: 403 });
		if (!action && method === "GET") return json(set);
		if (action === "schema" && method === "GET") return json(set.mediaSchema);
		if (action === "metadata" && method === "GET") return json(set);
		if (action === "view-metadata" && method === "GET") {
			const pointer = url.searchParams.get("mediaSetViewPointer");
			const branch = pointer ? Object.values(set.branches ?? {}).find((b) => b.branchName === pointer || b.branchRid === pointer) : set.branches?.[set.defaultBranchName];
			const view = set.views?.find((v) => v.viewRid === (branch?.viewRid ?? pointer));
			return view ? json({ ...set, viewRid: view.viewRid, view }) : missing("MediaSetView");
		}
		if (action === "pinned-view" && method === "GET") {
			const pointer = url.searchParams.get("viewPointer");
			const view = set.views?.find((v) => v.viewRid === pointer || set.branches?.[pointer ?? ""]?.viewRid === v.viewRid);
			return view ? json(view) : missing("MediaSetView");
		}
		if (itemRid === "addProvenanceDependencies" && method === "PUT") {
			const view = set.views?.find((value) => value.viewRid === action);
			if (!view) return missing("MediaSetView");
			const input = await body();
			const dependencies = Array.isArray(input) ? input : input?.dependencies ?? input?.provenanceDependencies;
			if (!Array.isArray(dependencies)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidDependencies" }, { status: 400 });
			view.provenanceDependencies = [...(view.provenanceDependencies ?? []), ...dependencies];
			await kvSet("mio", rid, set);
			return new Response(null, { status: 204 });
		}
		if (action === "is-staging" && method === "GET") return json(!!set.staging);
		if (action === "write-token" && method === "GET") {
			const pointer = url.searchParams.get("mediaSetViewPointer");
			if (pointer && !set.views?.some((view) => view.viewRid === pointer) && !Object.values(set.branches ?? {}).some((branch) => branch.branchName === pointer || branch.branchRid === pointer)) return missing("MediaSetView");
			if (!await can(currentUser().id, rid, "mio:write-media-set"))
				return json({ errorCode: "PERMISSION_DENIED", errorName: "MediaSetService:WriteAccessDenied" }, { status: 403 });
			return json(issueReadToken(rid, "*", currentUser().id, 3600, "write"));
		}
		if (action === "updateAdditionalAllowedInputSchemas" && method === "PUT") {
			const schemas = await body();
			if (!Array.isArray(schemas))
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MediaSetService:InvalidSchemas",
					},
					{ status: 400 },
				);
			set.additionalAllowedInputSchemas = schemas;
			await kvSet("mio", rid, set);
			return new Response(null, { status: 204 });
		}
		if (
			action === "transaction-policy" &&
			itemRid === "non-transactional" &&
			method === "PUT"
		) {
			set.transactionPolicy = {
				type: "nonTransactional",
				nonTransactional: {},
			};
			await kvSet("mio", rid, set);
			return new Response(null, { status: 204 });
		}
		if (action === "transactions") {
			if (!itemRid && method === "POST") {
				const transactionId = crypto.randomUUID();
				transactions.set(transactionId, {
					mediaSetRid: rid,
					transactionId,
					status: "OPEN",
					pending: new Map(),
					pendingDeletions: new Set(),
					branchName: url.searchParams.get("mediaSetBranch") ?? set.defaultBranchName,
					mode: url.searchParams.get("transactionMode") ?? "APPEND",
				});
				await persistTransaction(transactionId);
				return json({ transactionId });
			}
			if (itemRid === "active" && method === "GET") {
				const active = [...transactions.values()].find(
					(value) => value.mediaSetRid === rid && value.status === "OPEN" && value.branchName === (url.searchParams.get("mediaSetBranch") ?? set.defaultBranchName),
				);
				return json(active ? { transactionId: active.transactionId } : null);
			}
			const transaction = transactions.get(itemRid);
			if (!transaction || transaction.mediaSetRid !== rid)
				return missing("Transaction");
			if (transaction.status !== "OPEN")
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "MediaSetService:TransactionClosed",
					},
					{ status: 409 },
				);
			if (detail === "active" && method === "PUT")
				return json({ transactionId: itemRid, transactionMode: transaction.mode, mediaSetBranch: transaction.branchName });
			if (detail === "mode" && method === "POST") {
				const mode = await body();
				if (!mode || (typeof mode !== "string" && typeof mode !== "object"))
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidTransactionMode" }, { status: 400 });
				transaction.mode = mode;
				await persistTransaction(itemRid);
				return new Response(null, { status: 204 });
			}
			if (method === "POST" && (detail === "commit" || detail === "abort")) {
				if (detail === "commit") {
					await databaseTransaction(async () => {
						for (const id of transaction.pendingDeletions) await deleteItem(rid, id);
						for (const item of transaction.pending.values()) await persistItem(rid, item);
					});
					for (const id of transaction.pendingDeletions) collection.delete(id);
					for (const [id, item] of transaction.pending) {
						collection.set(id, item);
						dropRaster(`${rid}/${id}`);
						metadataCache.delete(id);
					}
					const head = set.branches?.[transaction.branchName];
					if (head) {
						const viewRid = `ri.mio.main.view.${crypto.randomUUID()}`;
						set.views = [
							...(set.views ?? []),
							{ viewRid, mediaSetRid: rid, createdAt: now() },
						];
						head.viewRid = viewRid;
						head.history = [...head.history, viewRid];
						await kvSet("mio", rid, set);
					}
				}
				transaction.pending.clear();
				transaction.pendingDeletions.clear();
				transaction.status = detail === "commit" ? "COMMITTED" : "ABORTED";
				await persistTransaction(itemRid);
				return new Response(null, { status: 204 });
			}
			return undefined;
		}
		if (
			((action === "paging" || action === "pagingWithPartialPathQuery") &&
				method === "POST") ||
			((action === "list-items" ||
				action === "list-items-within-path-descending" ||
				action === "listing-snapshot") &&
				method === "GET")
		) {
			const input = method === "POST" ? await body() : {};
			const prefix =
				action === "list-items-within-path-descending"
					? (itemRid ?? "")
					: (input.partialPath ?? "");
			const values = [...collection.values()]
				.filter((item) => item.path.startsWith(prefix) &&
					(!url.searchParams.get("inclusiveStart") || item.path >= (url.searchParams.get("inclusiveStart") ?? "")) &&
					(!url.searchParams.get("exclusiveEnd") || item.path < (url.searchParams.get("exclusiveEnd") ?? "")))
				.sort((a, b) => a.path.localeCompare(b.path));
			if (action === "list-items-within-path-descending") values.reverse();
			const start = Number(
				url.searchParams.get("pageToken") ?? input.pageToken ?? 0,
			);
			const size = Math.min(
				1000,
				Math.max(
					1,
					Number(
						url.searchParams.get("maximumPageSize") ?? input.pageSize ?? 100,
					),
				),
			);
			if (!Number.isInteger(start) || start < 0 || !Number.isInteger(size))
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MediaSetService:InvalidPage",
					},
					{ status: 400 },
				);
			return json({
				values: values.slice(start, start + size).map(({ bytes, ...item }) => ({
					...item,
					sizeBytes: bytes.byteLength,
				})),
				nextPageToken:
					start + size < values.length ? String(start + size) : null,
			});
		}
		if (
			action === "views" &&
			method === "GET" &&
			parts[4] === "items" &&
			(parts[6] === "read-token" || parts[6] === "resign-read-token")
		) {
			if (!set.views?.some((view) => view.viewRid === itemRid)) return missing("MediaSetView");
			if (!collection.has(parts[5])) return missing("MediaItem");
			const denied = readTokenDenied(req, rid, parts[5], "MediaSetService:InvalidReadToken");
			if (denied) return denied;
			return json(issueReadToken(rid, parts[5]));
		}
		if (action === "reference" && method === "GET") {
			const item = collection.get(itemRid ?? "");
			if (!item) return missing("MediaItem");
			const denied = readTokenDenied(req, rid, item.mediaItemRid, "MediaSetService:InvalidReadToken");
			if (denied) return denied;
			const viewRid = set.branches?.[set.defaultBranchName]?.viewRid ?? set.views?.[0]?.viewRid ?? rid;
			return json({ mimeType: item.mimeType, reference: { type: "mediaSetViewItem", mediaSetViewItem: { mediaSetViewItem: { mediaSetRid: rid, mediaSetViewRid: viewRid, mediaItemRid: item.mediaItemRid } } } });
		}
		if (action === "batch-read-token" && method === "POST")
			return json(issueReadToken(rid));
		const newView = () => {
			const view: MediaView = {
				viewRid: `ri.mio.main.view.${crypto.randomUUID()}`,
				mediaSetRid: rid,
				createdAt: now(),
			};
			set.views = [...(set.views ?? []), view];
			return view;
		};
		const branchesOf = () => {
			if (set.branches?.[set.defaultBranchName]) return set.branches;
			const view = set.views?.[0] ?? newView();
			set.branches = {
				...set.branches,
				[set.defaultBranchName]: {
					branchName: set.defaultBranchName,
					branchRid: `ri.mio.main.branch.${crypto.randomUUID()}`,
					mediaSetRid: rid,
					viewRid: view.viewRid,
					history: [view.viewRid],
					createdAt: view.createdAt,
					createdBy: me.id,
				},
			};
			return set.branches;
		};
		const page = (values: unknown[]) => {
			const start = Number(url.searchParams.get("pageToken") ?? 0) || 0;
			const size = Math.max(
				1,
				Math.min(1000, Number(url.searchParams.get("pageSize") ?? 100) || 100),
			);
			return json({
				values: values.slice(start, start + size),
				nextPageToken:
					start + size < values.length ? String(start + size) : null,
			});
		};
		const persist = () => kvSet("mio", rid, set);
		const badBranch = () =>
			json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "MediaSetService:InvalidBranch",
				},
				{ status: 400 },
			);
		if (action === "views" && method === "GET") {
			branchesOf();
			await persist();
			return page(set.views ?? []);
		}
		if (action === "reverse-branch-history" && method === "GET") {
			const name = url.searchParams.get("branchName") ?? set.defaultBranchName;
			const branchRid = url.searchParams.get("mediaSetBranchRid");
			const branch = branchRid ? Object.values(branchesOf()).find((value) => value.branchRid === branchRid) : branchesOf()[name];
			if (!branch) return missing("MediaSetBranch");
			const views = new Map((set.views ?? []).map((v) => [v.viewRid, v]));
			return page(
				[...branch.history].reverse().flatMap((v) => views.get(v) ?? []),
			);
		}
		if (action === "branches" && method === "POST") {
			const input = (await body()) ?? {};
			const name = input.branchName ?? input.branch;
			if (typeof name !== "string" || !name.trim()) return badBranch();
			const branches = branchesOf();
			if (branches[name])
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "MediaSetService:MediaSetBranchAlreadyExists",
					},
					{ status: 409 },
				);
			const parent =
				branches[input.parentBranchName ?? input.fromBranch ?? ""] ??
				Object.values(branches).find((b) => b.viewRid === input.viewRid) ??
				branches[set.defaultBranchName];
			const branch: MediaBranch = {
				branchName: name,
				branchRid: `ri.mio.main.branch.${crypto.randomUUID()}`,
				mediaSetRid: rid,
				viewRid: parent.viewRid,
				history: [...parent.history],
				createdAt: now(),
				createdBy: me.id,
			};
			branches[name] = branch;
			await persist();
			return json(branch);
		}
		if (action === "branches" && itemRid && method === "GET") {
			const branch = Object.values(branchesOf()).find(
				(b) => b.branchRid === itemRid || b.branchName === itemRid,
			);
			return branch ? json(branch) : missing("MediaSetBranch");
		}
		if (action === "branches" && itemRid && method === "DELETE") {
			const branches = branchesOf();
			if (!branches[itemRid]) return missing("MediaSetBranch");
			if (itemRid === set.defaultBranchName) return badBranch();
			delete branches[itemRid];
			await persist();
			return new Response(null, { status: 204 });
		}
		if (action === "resolve-branches" && method === "PUT") {
			const input = await body();
			const names: string[] = Array.isArray(input)
				? input
				: (input?.branchNames ?? input?.branches ?? []);
			const branches = branchesOf();
			return json(
				Object.fromEntries(
					names.flatMap((n) => (branches[n] ? [[n, branches[n]]] : [])),
				),
			);
		}
		if (action === "move-branch" && method === "PUT") {
			const known = branchesOf();
			const branch = Object.hasOwn(known, itemRid ?? "") ? known[itemRid ?? ""] : undefined;
			if (!branch) return missing("MediaSetBranch");
			const target = detail;
			if (!set.views?.some((v) => v.viewRid === target))
				return missing("MediaSetView");
			branch.viewRid = target;
			branch.history = [...branch.history.filter((v) => v !== target), target];
			await persist();
			return json(branch);
		}
		if (
			(action === "enable-retention" || action === "update-retention") &&
			method === "POST"
		) {
			const input = (await body()) ?? {};
			if (action === "update-retention" && !set.retention)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MediaSetService:RetentionNotEnabled",
					},
					{ status: 400 },
				);
			set.retention = { ...set.retention, ...input, enabled: true };
			await persist();
			return json(set.retention);
		}
		if (action === "streaming-items" && method === "POST") {
			const input = await body();
			const path = input?.mediaItemPath;
			if (typeof path !== "string" || !path) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:MissingMediaItemPath" }, { status: 400 });
			const mediaItemRid = `ri.mio.main.media-item.${crypto.randomUUID()}`;
			const manifest: StreamingManifest = { mediaItemRid, mediaItemPath: path, mimeType: input?.mimeType ?? "video/mp2t", segments: {}, thumbnails: {} };
			const item: MediaItem = { mediaItemRid, path, mimeType: "application/vnd.apple.mpegurl", createdAt: now(), createdBy: currentUser().id, bytes: new TextEncoder().encode("#EXTM3U\n").buffer };
			await persistItem(rid, item);
			await kvSet("mio-streaming", `${rid}/${mediaItemRid}`, manifest);
			streaming.set(`${rid}/${mediaItemRid}`, manifest);
			collection.set(mediaItemRid, item);
			return json({ mediaItemRid });
		}
		if (["streaming-segment-read-signed-urls", "streaming-segment-write-signed-urls", "streaming-thumbnail-read-signed-urls", "streaming-thumbnail-write-signed-urls"].includes(action ?? "") && method === "POST") {
			const input = await body();
			const id = input?.mediaItemRid;
			const manifest = streaming.get(`${rid}/${id}`);
			if (!manifest || !collection.has(id)) return missing("MediaItem");
			const write = action?.includes("write");
			if (!write) {
				const denied = readTokenDenied(req, rid, id, "MediaSetService:InvalidReadToken");
				if (denied) return denied;
			}
			const thumbnails = action?.includes("thumbnail");
			const entries = thumbnails ? input?.thumbnailIds : input?.segmentIds;
			if (!Array.isArray(entries) || entries.some((value: unknown) => typeof value !== "string" || !value)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidSegments" }, { status: 400 });
			const urls: Record<string, string> = Object.create(null);
			for (const entry of entries) {
				if (!write && !Object.hasOwn(thumbnails ? manifest.thumbnails : manifest.segments, entry)) return missing("StreamingSegment");
				const token = issueReadToken(rid, id, currentUser().id, 3600, write ? "write" : "read");
				urls[entry] = `${url.origin}/mio/api/media-set/${encodeURIComponent(rid)}/items/${encodeURIComponent(id)}/${thumbnails ? "streaming-thumbnails" : "streaming-segments"}/${encodeURIComponent(entry)}?${write ? "writeToken" : "readToken"}=${encodeURIComponent(token)}`;
			}
			return json({ urls });
		}
		if ((action === "initiate-media-item-upload" || action === "initiate-proxied-multipart-upload") && method === "POST") {
			const path = url.searchParams.get("mediaItemPath");
			if (!path) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:MissingMediaItemPath" }, { status: 400 });
			const transactionId = url.searchParams.get("transactionId") ?? undefined;
			if (transactionId && (transactions.get(transactionId)?.mediaSetRid !== rid || transactions.get(transactionId)?.status !== "OPEN")) return missing("Transaction");
			const token = crypto.randomUUID();
			const multipart = action === "initiate-proxied-multipart-upload";
			const upload: Upload = { rid, path, itemRid: `ri.mio.main.media-item.${crypto.randomUUID()}`, transactionId, multipart, proxied: multipart };
			if (upload.proxied) {
				await migrate();
				await databaseTransaction(async () => {
					await pg`insert into proxied_uploads (upload_token, media_set_rid, media_item_path, transaction_id) values (${token}, ${rid}, ${path}, ${transactionId ?? null})`;
					await kvSet("mio-uploads", token, upload);
				});
			} else await kvSet("mio-uploads", token, upload);
			uploads.set(token, upload);
			return json({ uploadToken: token, mediaItemRid: upload.itemRid, url: `${url.origin}/mio/api/media-set/${rid}/commit/${token}` });
		}
		if (action === "commit" && method === "PUT") {
			const upload = uploads.get(itemRid ?? "");
			if (!upload || upload.rid !== rid) return missing("Upload");
			if (upload.multipart) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidUploadPart" }, { status: 400 });
			const requestedId = url.searchParams.get("mediaItemRid");
			const bytes = await req.arrayBuffer();
			const item: MediaItem = { mediaItemRid: requestedId ?? upload.itemRid, path: upload.path, mimeType: req.headers.get("content-type") ?? "application/octet-stream", createdAt: now(), createdBy: currentUser().id, bytes };
			const transaction = upload.transactionId ? transactions.get(upload.transactionId) : undefined;
			if (upload.transactionId && (!transaction || transaction.status !== "OPEN")) return missing("Transaction");
			if (transaction) {
				transaction.pending.set(item.mediaItemRid, item);
				await persistTransaction(transaction.transactionId);
			} else {
				await persistItem(rid, item);
				collection.set(item.mediaItemRid, item);
			}
			upload.itemRid = item.mediaItemRid;
			await kvSet("mio-uploads", itemRid ?? "", upload);
			return json({ mediaItemRid: item.mediaItemRid });
		}
		if (action === "confirm-media-item-upload" && method === "POST") {
			const upload = uploads.get(itemRid ?? "");
			if (itemRid && (upload?.proxied || (kind === "media-set" && !upload))) {
				await migrate();
				const [staged] = await pg`select * from proxied_uploads where upload_token = ${itemRid} and media_set_rid = ${rid}`;
				if (!staged) return missing("Upload");
				if (!staged.etag) return upload
					? json({ errorCode: "CONFLICT", errorName: "MediaSetService:UploadNotComplete" }, { status: 409 })
					: missing("Upload");
				const key = await body();
				const encrypted = new Uint8Array(staged.bytes);
				const rawKey = typeof key?.encodedKey === "string" ? Buffer.from(key.encodedKey, "base64") : undefined;
				const iv = typeof key?.iv === "string" ? Buffer.from(key.iv, "base64") : undefined;
				if ((key?.algorithm === "AES/CTR/NoPadding" || key?.encodedKey != null || key?.iv != null) && (!rawKey || ![16, 24, 32].includes(rawKey.length) || iv?.length !== 16))
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidKeyMaterial" }, 400);
				let plain = encrypted;
				if (rawKey && iv) {
					if (key.algorithm === "AES/CTR/NoPadding") {
						const imported = await crypto.subtle.importKey("raw", rawKey, "AES-CTR", false, ["decrypt"]);
						plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CTR", counter: iv, length: 64 }, imported, encrypted));
					} else plain = new Uint8Array(createDecipheriv(`aes-${rawKey.length * 8}-ctr`, rawKey, iv).update(encrypted));
				}
				const transaction = staged.transaction_id ? transactions.get(staged.transaction_id) : undefined;
				if (staged.transaction_id && (transaction?.status !== "OPEN" || transaction.mediaSetRid !== rid)) return missing("Transaction");
				const mediaItemRid = upload?.itemRid ?? `ri.mio.main.media-item.${crypto.randomUUID()}`;
				const sniffed = rasterFormat(plain);
				const bytes = plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer;
				const mimeType = (sniffed ? mimeTypeFor("imagery", sniffed) : undefined) ?? "application/octet-stream";
				const item: MediaItem = { mediaItemRid, path: staged.media_item_path, mimeType, originallyUploadedFileMimeType: mimeType, mediaSchema: inferSchema(staged.media_item_path, mimeType, plain), createdAt: now(), createdBy: currentUser().id, bytes };
				if (transaction) {
					transaction.pending.set(mediaItemRid, item);
					await persistTransaction(transaction.transactionId);
				} else {
					await persistItem(rid, item);
					collection.set(mediaItemRid, item);
				}
				await pg`delete from proxied_uploads where upload_token = ${itemRid}`;
				if (upload) {
					uploads.delete(itemRid);
					await pg`delete from kv where namespace = 'mio-uploads' and key = ${itemRid}`;
				}
				return json({ mediaItemRid, mediaType: mimeType });
			}
			if (!upload || upload.rid !== rid) return missing("Upload");
			let item = collection.get(upload.itemRid) ?? transactions.get(upload.transactionId ?? "")?.pending.get(upload.itemRid);
			if (upload.multipart) {
				if (!upload.completed) return json({ errorCode: "CONFLICT", errorName: "MediaSetService:UploadNotComplete" }, { status: 409 });
				const [saved] = await pg`select value from kv where namespace = 'mio-uploads' and key = ${itemRid}`;
				const bytes = Buffer.concat((saved.value.partIds as number[]).map((id) => Buffer.from(uploadParts.get(itemRid ?? "")?.get(id)?.data ?? "", "base64")));
				const key = await body();
				if (key?.algorithm !== "AES/CTR/NoPadding" || !key?.encodedKey || !key?.iv) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidUploadEncryption" }, { status: 400 });
				const imported = await crypto.subtle.importKey("raw", Buffer.from(key.encodedKey, "base64"), "AES-CTR", false, ["decrypt"]);
				const decoded = await crypto.subtle.decrypt({ name: "AES-CTR", counter: Buffer.from(key.iv, "base64"), length: 64 }, imported, bytes);
				item = { mediaItemRid: upload.itemRid, path: upload.path, mimeType: "application/octet-stream", createdAt: now(), createdBy: currentUser().id, bytes: decoded };
				const transaction = upload.transactionId ? transactions.get(upload.transactionId) : undefined;
				if (upload.transactionId && (!transaction || transaction.status !== "OPEN")) return missing("Transaction");
				if (transaction) { transaction.pending.set(item.mediaItemRid, item); await persistTransaction(transaction.transactionId); }
				else { await persistItem(rid, item); collection.set(item.mediaItemRid, item); }
				await pg`delete from kv where namespace = 'mio-upload-parts' and value->>'token' = ${itemRid}`;
				uploadParts.delete(itemRid ?? "");
			}
			if (!item) return missing("MediaItem");
			uploads.delete(itemRid ?? "");
			await pg`delete from kv where namespace = 'mio-uploads' and key = ${itemRid}`;
			return json({ mediaItemRid: item.mediaItemRid, mediaType: item.mimeType });
		}
		if (action === "register-access-pattern" && method === "POST") {
			const input = await body();
			const name = input?.accessPatternName ?? input?.name;
			if (typeof name !== "string" || !name) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidAccessPattern" }, { status: 400 });
			set.accessPatterns[name] = input;
			await persist();
			return json({ name, accessPattern: input });
		}
		if (action === "remove-access-pattern" && method === "POST") {
			const input = await body();
			const name = typeof input === "string" ? input : input?.accessPatternName ?? input?.name;
			if (!set.accessPatterns[name]) return missing("AccessPattern");
			delete set.accessPatterns[name];
			await persist();
			return new Response(null, { status: 204 });
		}
		if (action === "register-media-item" && method === "POST") {
			const input = await body();
			const path = input?.mediaItemPath ?? input?.physicalItemName;
			if (typeof path !== "string" || !path) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:MissingMediaItemPath" }, { status: 400 });
			const mediaItemRid = `ri.mio.main.media-item.${crypto.randomUUID()}`;
			const original = items.get("temporary")?.get(input?.physicalItemName) ?? [...collection.values()].find((value) => value.path === input?.physicalItemName);
			if (!original) return missing("MediaItem");
			const transactionId = url.searchParams.get("transactionId");
			const transaction = transactionId ? transactions.get(transactionId) : undefined;
			if (transactionId && (!transaction || transaction.mediaSetRid !== rid || transaction.status !== "OPEN")) return missing("Transaction");
			const item: MediaItem = { ...original, mediaItemRid, path, createdAt: now(), createdBy: currentUser().id };
			if (transaction) {
				transaction.pending.set(mediaItemRid, item);
				await persistTransaction(transaction.transactionId);
			} else {
				await persistItem(rid, item);
				collection.set(mediaItemRid, item);
			}
			return json({ mediaItemRid, mediaType: item.mimeType });
		}
		if (action === "delete-prior-media-items-at-path" || (action === "items-by-path" && !itemRid && method === "DELETE")) {
			if (method !== "DELETE") return undefined;
			const input = await body();
			const paths = Array.isArray(input) ? input : input?.mediaItemPaths ?? (input?.mediaItemPath ? [input.mediaItemPath] : []);
			if (!Array.isArray(paths)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidMediaItems" }, { status: 400 });
			const transactionId = url.searchParams.get("transactionId");
			const transaction = transactionId ? transactions.get(transactionId) : undefined;
			if (transactionId && (!transaction || transaction.mediaSetRid !== rid || transaction.status !== "OPEN")) return missing("Transaction");
			const requested = new Set(paths);
			const matching = [...collection.values()].filter((item) => requested.has(item.path));
			const newest = new Map<string, MediaItem>();
			for (const item of matching) if (!newest.has(item.path) || item.createdAt >= (newest.get(item.path)?.createdAt ?? "")) newest.set(item.path, item);
			const removed = matching.filter((item) => action !== "delete-prior-media-items-at-path" || newest.get(item.path) !== item).map((item) => item.mediaItemRid);
			if (transaction) {
				for (const id of removed) transaction.pendingDeletions.add(id);
				await persistTransaction(transaction.transactionId);
			} else {
				await databaseTransaction(async () => {
					for (const id of removed) await deleteItem(rid, id);
				});
				for (const id of removed) collection.delete(id);
			}
			return json({ mediaItemRids: removed });
		}
		if ((action === "validate-transformations" || action === "validate-transformations-result") && method === "POST") {
			const input = await body();
			const transformations = Array.isArray(input) ? input : input?.transformations ?? (input?.type || input?.transformation ? [input] : undefined);
			if (!Array.isArray(transformations) || !transformations.length) return json({ type: "invalid", invalid: { reason: "at least one transformation is required" } });
			const formats = new Map([
				["image", "image/png"], ["documentToImage", "image/png"], ["videoToImage", "image/png"],
				["tiledFormatToImage", "image/png"], ["dicomToImage", "image/png"], ["imageToDocument", "application/pdf"],
				["imageToText", "text/plain"], ["audioToText", "text/plain"], ["emailToText", "text/plain"], ["documentToText", "text/plain"],
			]);
			const outputs = transformations.map((entry) => {
				const value = entry?.transformation ?? entry;
				if (!value || typeof value !== "object") return undefined;
				const type = value.type ?? Object.keys(value).find((key) => formats.has(key));
				return type && value[type] && typeof value[type] === "object" ? formats.get(type) : undefined;
			});
			if (outputs.some((format) => !format)) return json({ type: "invalid", invalid: { reason: "unsupported transformation" } });
			return json({ type: "valid", valid: { outputMimeType: outputs.at(-1) } });
		}
		if (action === "get-paths" && method === "PUT") {
			const payload = await body();
			const itemRids = Array.isArray(payload) ? payload : payload?.mediaItemRids;
			if (!Array.isArray(itemRids)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidMediaItems" }, { status: 400 });
			const paths: Record<string, string> = Object.create(null);
			for (const r of itemRids) {
				const denied = readTokenDenied(req, rid, r, "MediaSetService:InvalidReadToken");
				if (denied) return denied;
				const item = collection.get(r);
				if (item?.path) paths[r] = item.path;
			}
			return json({ paths });
		}
		if (
			action === "items" &&
			(!itemRid || itemRid === "atomic") &&
			method === "PUT"
		) {
			const transactionId = url.searchParams.get("transactionId");
			const transaction = transactionId
				? transactions.get(transactionId)
				: undefined;
			if (transactionId && (!transaction || transaction.mediaSetRid !== rid))
				return missing("Transaction");
			if (transaction && transaction.status !== "OPEN")
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "MediaSetService:TransactionClosed",
					},
					{ status: 409 },
				);
			const mediaItemPath = url.searchParams.get("mediaItemPath");
			if (!mediaItemPath)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MediaSetService:MissingMediaItemPath",
					},
					{ status: 400 },
				);
			const mediaItemRid =
				url.searchParams.get("mediaItemRid") ??
				`ri.mio.main.media-item.${crypto.randomUUID()}`;
			const uploaded = await req.arrayBuffer();
			const declared =
				req.headers.get("content-type") ?? "application/octet-stream";
			const schema = inferSchema(
				mediaItemPath,
				declared,
				new Uint8Array(uploaded),
			);
			const sniffed = rasterFormat(new Uint8Array(uploaded));
			const resolved =
				declared === "application/octet-stream" || declared.startsWith("text/plain")
					? (sniffed ? mimeTypeFor("imagery", sniffed) : undefined) ??
						(schema.type !== "untyped"
							? mimeTypeFor(
									schema.type,
									String(
										(
											(schema as Record<string, Record<string, Record<string, unknown>>>)[
												schema.type
											]?.format as Record<string, unknown> | undefined
										)?.type ?? "",
									),
								)
							: undefined) ??
						declared
					: declared;
			const item = {
				mediaItemRid,
				path: mediaItemPath,
				mimeType: resolved,
				originallyUploadedFileMimeType: declared,
				mediaSchema: schema,
				createdAt: new Date().toISOString(),
				createdBy: me.id,
				bytes: uploaded,
			};
			metadataCache.delete(mediaItemRid);
			dropRaster(`${rid}/${mediaItemRid}`);
			if (transaction) {
				transaction.pending.set(mediaItemRid, item);
				await persistTransaction(transaction.transactionId);
			} else {
				await persistItem(rid, item);
				collection.set(mediaItemRid, item);
			}
			return json({ mediaItemRid });
		}
		if (action === "items" && !itemRid && method === "DELETE") {
			const transactionId = url.searchParams.get("transactionId");
			const transaction = transactionId
				? transactions.get(transactionId)
				: undefined;
			if (
				transactionId &&
				(!transaction ||
					transaction.mediaSetRid !== rid ||
					transaction.status !== "OPEN")
			) {
				return missing("Transaction");
			}

			const input = await body();
			const ids = Array.isArray(input) ? input : input.mediaItemRids;
			if (!Array.isArray(ids))
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "MediaSetService:InvalidMediaItems",
					},
					{ status: 400 },
				);
			for (const id of ids) {
				if (transaction) {
					transaction.pendingDeletions.add(id);
				} else {
					await deleteItem(rid, id);
					collection.delete(id);
				}
			}
			if (transaction) await persistTransaction(transaction.transactionId);
			return new Response(null, { status: 204 });
		}
		if (action === "items-by-path" && itemRid) {
			const item = [...collection.values()].find(
				(value) => value.path === itemRid,
			);
			if (!item) return missing("MediaItem");
			if (method === "GET") {
				const denied = readTokenDenied(
					req,
					rid,
					item.mediaItemRid,
					"MediaSetService:InvalidReadToken",
				);
				if (denied) return denied;
			}
			if (method === "DELETE") {
				const transactionId = url.searchParams.get("transactionId");
				const transaction = transactionId
					? transactions.get(transactionId)
					: undefined;
				if (
					transactionId &&
					(!transaction ||
						transaction.mediaSetRid !== rid ||
						transaction.status !== "OPEN")
				) {
					return missing("Transaction");
				}
				if (transaction) {
					transaction.pendingDeletions.add(item.mediaItemRid);
					await persistTransaction(transaction.transactionId);
				} else {
					await deleteItem(rid, item.mediaItemRid);
					collection.delete(item.mediaItemRid);
				}
				return new Response(null, { status: 204 });
			}
			if (method === "GET" && detail === "rid") return json(item.mediaItemRid);
			if (method === "GET" && !detail)
				return new Response(item.bytes, {
					headers: {
						"content-type": item.mimeType,
						"x-content-type-options": "nosniff",
						"content-security-policy": "default-src 'none'; sandbox",
					},
				});
			return undefined;
		}
		if (
			(kind === "media-set" && action === "transformed-items" && method === "POST") ||
			(action === "items" && itemRid)
		) {
			const item = itemRid ? collection.get(itemRid) : undefined;
			if (!itemRid || !item) return missing("MediaItem");
			if (action === "items" && (detail === "streaming-segments" || detail === "streaming-thumbnails")) {
				const manifest = streaming.get(`${rid}/${itemRid}`);
				if (!manifest || !parts[5]) return missing("StreamingSegment");
				const records = detail === "streaming-thumbnails" ? manifest.thumbnails : manifest.segments;
				if (method === "PUT") {
					if (!writeToken) return json({ errorCode: "PERMISSION_DENIED", errorName: "MediaSetService:InvalidWriteToken" }, { status: 403 });
					const startTimestampMs = Number(req.headers.get("x-start-timestamp-ms") ?? Date.now());
					const durationMs = Number(req.headers.get("x-duration-ms") ?? 0);
					if (!Number.isFinite(startTimestampMs) || !Number.isFinite(durationMs) || durationMs < 0) return json({ errorName: "Default:InvalidArgument" }, 400);
					Object.defineProperty(records, parts[5], { value: Buffer.from(await req.arrayBuffer()).toString("base64"), enumerable: true, writable: true, configurable: true });
					if (detail === "streaming-segments") {
						manifest.segmentMetadata ??= {};
						Object.defineProperty(manifest.segmentMetadata, parts[5], { value: { startTimestampMs, endTimestampMs: startTimestampMs + durationMs, trackType: req.headers.get("x-track-type") ?? "VIDEO", segmentKind: req.headers.get("x-segment-kind") ?? "MEDIA" }, enumerable: true, writable: true, configurable: true });
					}
					await kvSet("mio-streaming", `${rid}/${itemRid}`, manifest);
					return new Response(null, { status: 204 });
				}
				if (method === "GET") {
					const denied = readTokenDenied(req, rid, itemRid, "MediaSetService:InvalidReadToken");
					if (denied) return denied;
					if (!Object.hasOwn(records, parts[5])) return missing("StreamingSegment");
					return new Response(Buffer.from(records[parts[5]], "base64"), { headers: { "content-type": detail === "streaming-thumbnails" ? "image/png" : manifest.mimeType } });
				}
				return undefined;
			}
			if (method === "GET" || method === "POST" || method === "PUT") {
				const denied = readTokenDenied(
					req,
					rid,
					itemRid,
					"MediaSetService:InvalidReadToken",
				);
				if (denied) return denied;
			}
			if (detail === "access-patterns" && (method === "GET" || method === "POST")) {
				const name = parts[5];
				const outputPath = parts.slice(6).join("/");
				const configuration = (Object.hasOwn(set.accessPatterns, name) ? set.accessPatterns[name] : undefined) as {
					transformation?: Record<string, unknown>;
					transformations?: { outputPath?: string; transformation: Record<string, unknown> }[];
				} | undefined;
				if (!configuration && !["_PREVIEW", "_THUMBNAIL", "_ORIGINAL", "_STREAM"].includes(name))
					return missing("AccessPattern");
				if (method === "POST" || configuration) {
					const input = method === "POST" ? await body() : configuration;
					const selected = Array.isArray(input?.transformations)
						? input.transformations.find((value: { outputPath?: string } | null) => value && (value.outputPath ?? "") === outputPath)
						: undefined;
					const transformation = selected?.transformation ?? (!outputPath ? input?.transformation : undefined);
					if (transformation) {
						return this.handle({
							req,
							url,
							path: `/mio/api/media-set/${encodeURIComponent(rid)}/items/${encodeURIComponent(itemRid)}/transformV2`,
							method: "POST",
							body: async () => ({ transformation }),
						});
					}
				}
				if (outputPath || configuration) return missing("AccessPatternPath");
				if (name === "_PREVIEW" || name === "_THUMBNAIL") {
					const rendered = renderedImage(item, name === "_THUMBNAIL" ? 256 : 2048, name === "_THUMBNAIL" ? 256 : 2048);
					if (rendered) return png(rendered);
				}
				return new Response(item.bytes, { headers: { "content-type": item.mimeType, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
			}
			if (
				method === "POST" &&
				(detail === "transformV2" || detail === "transform")
			) {
				const input = await body();
				const transformation =
					input?.transformations?.[0]?.transformation ?? input?.transformation;
				const image =
					transformation?.image ??
					transformation?.tiledFormatToImage ??
					transformation?.dicomToImage;
				if (image) {
					const operations = Array.isArray(image.operations)
						? image.operations
						: [];
					const rendered = applyImageOperations(item, operations);
					if (rendered) return png(rendered);
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "BinaryMediaSetService:InvalidImageTransformation" }, { status: 400 });
				}
				if (transformation?.documentToImage || transformation?.videoToImage)
					return png(renderedImage(item, 1024, 1024) ?? documentThumbnail(item));
				if (transformation?.imageToDocument)
					return new Response(item.bytes, {
						headers: { "content-type": "application/pdf" },
					});
				if (
					transformation?.imageToText ||
					transformation?.audioToText ||
					transformation?.emailToText
				)
					return textResponse(printableText(item, 0));
				const documentToText = transformation?.documentToText;
				if (!documentToText)
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "BinaryMediaSetService:UnsupportedTransformation" }, { status: 400 });
				const operation = documentToText?.operation?.extractVlmText;
				const start = Number(operation?.pageRange?.startPageInclusive ?? 0);
				const end = Number(operation?.pageRange?.endPageExclusive ?? start + 1);
				if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end - start > 50)
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
				if (operation?.llmSpec?.type === "chat") {
					const pages = [];
					for (let page = start; page < end; page++) {
						const extracted = (await extractedPage(rid, item, page)) ?? (await documentExtraction(item, page));
						if (!extracted) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { page } }, { status: 400 });
						pages.push({ page, ...extracted });
					}
					try {
						const result = await extractDocumentFields(operation.llmSpec.chat, pages, {
							mediaSetRid: rid,
							mediaItemRid: itemRid,
							contentHash: new Bun.CryptoHasher("sha256").update(item.bytes).digest("hex"),
						});
						if (operation.preprocessingConfiguration?.type !== "layoutAware") return json(result);
						return json({ ...result, pages: { type: "layoutPages", layoutPages: pages.map(({ page, blocks }, index) => ({ page, blocks: blocks.map((block, blockIndex) => ({ block, languages: block.languages, vlmEnhancedText: blockIndex === 0 ? result.pages.textPages[index].vlmEnhancedText : "" })) })) } });
					} catch {
						return json({ errorCode: "INTERNAL", errorName: "Default:Internal" }, { status: 500 });
					}
				}
				const wantsLayout =
					operation?.preprocessingConfiguration?.type === "layoutAware";
				if (wantsLayout) {
					return json({
						pages: {
							type: "layoutPages",
							layoutPages: Array.from({ length: end - start }, (_, index) => {
								const page = start + index;
								return {
									page,
									blocks: [
										{
											block: textBlock(item, page),
											vlmEnhancedText: printableText(item, page),
										},
									],
								};
							}),
						},
						metrics: { tokenUsage },
					});
				}
				return json({
					pages: {
						type: "textPages",
						textPages: Array.from({ length: end - start }, (_, index) => {
							const page = start + index;
							return { page, vlmEnhancedText: printableText(item, page) };
						}),
					},
					metrics: { tokenUsage },
				});
			}
			if (kind === "image-set" && method === "GET" && detail === "embedding") {
				if (parts[5] !== "local-spatial-rgb-v1") return missing("EmbeddingModel");
				const raster = imageOf(item);
				if (!raster) return json({ errorCode: "INVALID_ARGUMENT", errorName: "BinaryImageSetService:InvalidImage" }, { status: 400 });
				const pooled = resample(raster, 4, 4).rgba;
				const channels = Array.from(pooled).flatMap((channel, index) => index % 4 === 3 ? [] : [channel * pooled[index - index % 4 + 3] / 255]);
				const norm = Math.hypot(...channels) || 1;
				const bytes = new ArrayBuffer(channels.length * 4);
				const view = new DataView(bytes);
				for (const [index, channel] of channels.entries()) view.setFloat32(index * 4, channel / norm, true);
				return new Response(bytes, { headers: { "content-type": "application/octet-stream" } });
			}
			if (kind === "image-set" && method === "PUT" && detail === "v2" && (parts[5] === "text" || parts[5] === "layout")) {
				const input = await body();
				const languages = input?.config?.languages ?? ["eng"];
				if (!Array.isArray(languages) || languages.length > 8 || !languages.every((language) => typeof language === "string" && /^[a-z]{2,3}(?:_[a-zA-Z]+)?$/.test(language)))
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "BinaryImageSetService:InvalidOcrLanguages" }, { status: 400 });
				const raster = imageOf(item);
				if (!raster) return json({ errorCode: "INVALID_ARGUMENT", errorName: "BinaryImageSetService:InvalidImage" }, { status: 400 });
				try {
					const result = await extractImageText(raster, languages.length ? languages.map((language) => language === "en" ? "eng" : language) : ["eng"]);
					return binaryJson({ pages: parts[5] === "layout" ? [result.blocks] : [{ page: 0, text: result.text }] });
				} catch {
					return json({ errorCode: "UNAVAILABLE", errorName: "BinaryImageSetService:OcrUnavailable" }, { status: 503 });
				}
			}
			if (kind === "image-set" && method === "GET" && detail === "tile") {
				const [zoom, x, y] = parts.slice(5).map(Number);
				if (![zoom, x, y].every((n) => Number.isSafeInteger(n) && n >= 0))
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "BinaryImageSetService:InvalidTile" }, { status: 400 });
				const entry = rasterFor(`${rid}/${itemRid}`, item.bytes);
				if (!entry) return json({ errorCode: "INVALID_ARGUMENT", errorName: "BinaryImageSetService:InvalidImage" }, { status: 400 });
				const top = maxLevelFor(entry.raster.width, entry.raster.height);
				return png(sourceTile(entry, Math.min(zoom, top), x, y) ?? blankTile());
			}
			if (kind === "image-set" && method === "GET" && detail === "chip") {
				const [left, top, width, height] = parts.slice(5).map(Number);
				const raster = imageOf(item);
				if (!raster) return json({ errorCode: "INVALID_ARGUMENT", errorName: "BinaryImageSetService:InvalidImage" }, { status: 400 });
				if (![left, top, width, height].every(Number.isSafeInteger) || left < 0 || top < 0 || width < 1 || height < 1 || left >= raster.width || top >= raster.height)
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "BinaryImageSetService:InvalidChip" }, { status: 400 });
				const chip = crop(raster, left, top, width, height);
				return png(encodePng(chip.rgba, chip.width, chip.height));
			}
			if (
				kind === "image-set" &&
				method === "GET" &&
				(detail === "thumbnail" || detail === "preview")
			) {
				const limit = detail === "thumbnail" ? 256 : 2048;
				const rendered = renderedImage(item, limit, limit);
				if (rendered) return png(rendered);
				return new Response(item.bytes, {
					headers: {
						"content-type": item.mimeType,
						"x-content-type-options": "nosniff",
						"content-security-policy": "default-src 'none'; sandbox",
					},
				});
			}
			if (method === "GET" && (!detail || detail === "original-file")) {
				return new Response(item.bytes, {
					headers: {
						"content-type": detail ? item.mimeType : "application/octet-stream",
						"x-content-type-options": "nosniff",
						"content-security-policy": "default-src 'none'; sandbox",
					},
				});
			}
			if (method === "GET" && detail === "info") {
				const { bytes, ...info } = item;
				return json({
					...info,
					viewRid: rid,
					logicalTimestamp: Date.parse(item.createdAt),
					originallyUploadedFileMimeType:
						item.originallyUploadedFileMimeType ?? item.mimeType,
					mediaMetadata: metadataFor(item),
					sizeBytes: bytes.byteLength,
				});
			}
			if (method === "GET" && detail === "metadata")
				return json(metadataFor(item));
			if (method === "GET" && detail === "write-access") {
				const presented = req.headers.get("writetoken") ?? url.searchParams.get("writeToken");
				if (presented !== null) return json(readTokenValid(presented, rid, itemRid, currentUser().id, "write"));
				return json(await can(currentUser().id, rid, "mio:write-media-set"));
			}
			if (method === "POST" && detail === "access-patterns-hint") {
				const denied = readTokenDenied(req, rid, itemRid, "MediaSetService:InvalidReadToken");
				if (denied) return denied;
				const name = parts[5] ?? "";
				if (!Object.hasOwn(set.accessPatterns, name)) return missing("AccessPattern");
				return json({ accessPatternName: name, mediaItemRid: itemRid, mediaMetadata: metadataFor(item) });
			}
			if (method === "POST" && ["transformation-hint", "transformation-hint-v2", "tracked-transform"].includes(detail ?? "")) {
				const denied = readTokenDenied(req, rid, itemRid, "MediaSetService:InvalidReadToken");
				if (denied) return denied;
				const input = await body();
				const transformation = input?.transformation ?? input?.transformations?.[0]?.transformation ?? input;
				const image = transformation?.image;
				if (image) {
					const result = applyImageOperations(item, image.operations ?? []);
					if (!result) return json({ type: "failed", failed: { reason: "unsupported image" } });
					return json({ type: "successful", successful: { outputMimeType: "image/png", sizeBytes: result.byteLength } });
				}
				return json({ type: "failed", failed: { reason: "unsupported transformation" } });
			}
			if (method === "POST" && detail === "signed-url" && ["transformation-result", "transformation-results"].includes(parts[5] ?? "")) {
				const denied = readTokenDenied(req, rid, itemRid, "MediaSetService:InvalidReadToken");
				if (denied) return denied;
				const input = await body();
				const requests = parts[5] === "transformation-results" ? (Array.isArray(input) ? input : input?.transformations ?? []) : [input];
				if (!Array.isArray(requests)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:InvalidTransformations" }, { status: 400 });
				const links = [];
				for (const request of requests) {
					const transformation = request?.transformation ?? request;
					const image = transformation?.image;
					if (!image) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:UnsupportedTransformation" }, { status: 400 });
					const bytes = applyImageOperations(item, image.operations ?? []);
					if (!bytes) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MediaSetService:UnsupportedTransformation" }, { status: 400 });
					const resultRid = `ri.mio.main.media-item.${crypto.randomUUID()}`;
					const result: MediaItem = { ...item, mediaItemRid: resultRid, path: `${item.path}.transformed.png`, mimeType: "image/png", bytes: Uint8Array.from(bytes).buffer };
					await persistItem(rid, result);
					collection.set(resultRid, result);
					const token = issueReadToken(rid, resultRid);
					links.push({ url: `${url.origin}/mio/api/media-set/${encodeURIComponent(rid)}/items/${encodeURIComponent(resultRid)}/original-file?readToken=${encodeURIComponent(token)}` });
				}
				return json(parts[5] === "transformation-results" ? { results: links } : links[0]);
			}
			if (method === "GET" && detail === "signed-url") {
				const token = issueReadToken(rid, itemRid);
				return json({
					url: `${url.origin}/mio/api/${kind}/${encodeURIComponent(rid)}/items/${encodeURIComponent(itemRid)}/original-file?readToken=${encodeURIComponent(token)}`,
				});
			}
			if (kind === "image-set") {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "BinaryImageSetService:UnsupportedImageOperation",
					},
					{ status: 400 },
				);
			}
		}
		return undefined;
	},
} satisfies Service;

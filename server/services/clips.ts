import { kvGet } from "../db";
import { assertAccess, authorize } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { type Ctx, json, type Service } from "../router";

type Media = { contentType: string; media: string };
type Capture = {
	version: string;
	media?: Media;
	producerMetadata?: unknown;
	referencedGids?: unknown;
	createdAt: string;
};
type Clip = {
	clipGid: string;
	gid: string;
	name: string;
	description?: string;
	sourceGid: string;
	type: string;
	isPersonal: boolean;
	owner: string;
	createdAt?: string;
	modifiedAt?: string;
	captures: Capture[];
};
const { map: clips, save } = await persistentMap<string, Clip>(
	"clips",
	"clips",
);
const { map: tokens, save: saveTokens } = await persistentMap<string, string>(
	"clips",
	"tokens",
);
const bad = () =>
	json(
		{ errorCode: "INVALID_ARGUMENT", errorName: "Clips:InvalidArgument" },
		400,
	);
const missing = () =>
	json({ errorCode: "NOT_FOUND", errorName: "Clips:ClipNotFound" }, 404);
const capture = (input: {
	media?: Media;
	producerMetadata?: unknown;
	referencedGids?: unknown;
}): Capture => ({
	version: crypto.randomUUID(),
	media: input.media,
	producerMetadata: input.producerMetadata,
	referencedGids: input.referencedGids,
	createdAt: new Date().toISOString(),
});
const visibleToCaller = (clip: Clip) =>
	!clip.isPersonal || clip.owner === currentUser().id;
const modifiedAt = (clip: Clip) =>
	clip.modifiedAt ?? clip.captures.at(-1)?.createdAt;
const sortValue = (clip: Clip, field: unknown) => {
	if (field === "NAME") return clip.name;
	if (field === "CREATED_TIME") return clip.createdAt ?? clip.captures[0]?.createdAt ?? "";
	if (field === "LAST_MODIFIED_TIME") return modifiedAt(clip) ?? "";
	return "";
};
const metadata = (clip: Clip) => ({
	...clip,
	captures: undefined,
	latestVersion: clip.captures.at(-1)?.version,
	lastModified: {
		userId: clip.owner,
		timestamp: modifiedAt(clip),
	},
});
const captureDetails = (clip: Clip, item: Capture) => ({
	...item,
	clipGid: clip.gid,
	created: { userId: clip.owner, timestamp: item.createdAt },
});
const captureMetadata = (clip: Clip, item: Capture) => ({
	...captureDetails(clip, item),
	media: undefined,
});
const properties = (clip: Clip) => ({
	...metadata(clip),
	isMedialess: clip.type === "TEXT_CLIP",
	created: { userId: clip.owner, timestamp: clip.createdAt ?? clip.captures[0]?.createdAt },
});
const clipMetadata = (clip: Clip) => {
	const props = properties(clip);
	const item = clip.captures.at(-1);
	return {
		...props,
		properties: props,
		capture: item ? captureMetadata(clip, item) : undefined,
	};
};
const makeService = (prefix: string): Service => ({
	name: `clips-${prefix}`,
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const sourceAccess = new Map<string, Promise<boolean>>();
		const canReadSource = (sourceGid: string) => {
			const cached = sourceAccess.get(sourceGid);
			if (cached) return cached;
			const readable = authorize(sourceGid).then(({ allowed }) => allowed);
			sourceAccess.set(sourceGid, readable);
			return readable;
		};
		const canView = async (clip: Clip) =>
			visibleToCaller(clip) && (await canReadSource(clip.sourceGid));
		const readableClips = async (candidates: Clip[]) => {
			const allowed = await Promise.all(candidates.map(canView));
			return candidates.filter((_, index) => allowed[index]);
		};
		const mediaMatch = /^\/load-clip-media(?:-with-cookie)?\/([^/]+)$/.exec(
			path,
		);
		if (mediaMatch && ctx.method === "GET") {
			const clip = clips.get(decodeURIComponent(mediaMatch[1]));
			if (
				!clip ||
				!(await canReadSource(clip.sourceGid)) ||
				(!visibleToCaller(clip) &&
					tokens.get(clip.gid) !== ctx.url.searchParams.get("authToken"))
			)
				return missing();
			const version = ctx.url.searchParams.get("version");
			const found = version
				? clip.captures.find((item) => item.version === version)
				: clip.captures.at(-1);
			if (!found?.media) return missing();
			return new Response(Buffer.from(found.media.media, "base64"), {
				headers: {
					"content-type": found.media.contentType || "application/octet-stream",
					"cache-control": "private, no-store",
					"content-security-policy": "sandbox",
					"x-content-type-options": "nosniff",
				},
			});
		}
		if (path === "/settings" && ctx.method === "GET")
			return json(
				(await kvGet<{ restrictedViewsEnabled: boolean }>(
					"clips",
					"settings",
				)) ?? { restrictedViewsEnabled: false },
			);
		if (!["POST", "PUT", "DELETE"].includes(ctx.method)) return undefined;
		if (
			![
				"/create-text-clip",
				"/create-image-clip",
				"/create-video-clip",
				"/create-clip-versions",
				"/bulk-load-clip-metadata",
				"/load-clip",
				"/list-capture-metadata",
				"/list-version-ids",
				"/load-clip-metadata-for-source",
				"/load-thumbnail",
				"/search-clips",
				"/edit-clips",
				"/update-is-personal",
				"/delete-capture",
				"/delete-clip",
				"/get-clip-permissions",
				"/source-has-restricted-view",
				"/maybe-create-auth-token-for-clip",
				"/revoke-auth-token-for-clip",
				"/refresh-clip",
				"/edit-imageless-capture",
			].includes(path)
		)
			return undefined;
		const input = path === "/create-video-clip" ? {} : await ctx.body();
		if (!input || typeof input !== "object" || Array.isArray(input)) return bad();
		if (
			path.startsWith("/create-") &&
			path.endsWith("-clip") &&
			ctx.method === "POST"
		) {
			const video = path === "/create-video-clip";
			const name = video ? ctx.req.headers.get("name") : input.name;
			const sourceGid = video
				? ctx.req.headers.get("source-gid")
				: input.sourceGid;
			if (
				typeof name !== "string" ||
				!name ||
				typeof sourceGid !== "string" ||
				!sourceGid
			)
				return bad();
			await assertAccess(sourceGid);
			const gid = `ri.clips.main.clip.${crypto.randomUUID()}`;
			const media = video
				? {
						contentType:
							ctx.req.headers.get("clip-content-type") || "video/mp4",
						media: Buffer.from(await ctx.req.arrayBuffer()).toString("base64"),
					}
				: input.media;
			if (
				media &&
				(typeof media.contentType !== "string" ||
					typeof media.media !== "string")
			)
				return bad();
			const producerMetadataHeader = video
				? ctx.req.headers.get("producer-metadata")
				: null;
			let producerMetadata = input.producerMetadata;
			if (producerMetadataHeader) {
				try {
					producerMetadata = JSON.parse(producerMetadataHeader);
				} catch {
					return bad();
				}
			}
			const referencedGids = video
				? ctx.url.searchParams.getAll("referencedGids")
				: input.referencedGids;
			const firstCapture = capture({ producerMetadata, referencedGids, media });
			const clip: Clip = {
				gid,
				clipGid: gid,
				name,
				sourceGid,
				type: `${path.slice(8, -5).toUpperCase()}_CLIP`,
				description: video
					? (ctx.req.headers.get("description") ?? undefined)
					: input.description,
				isPersonal: video
					? ctx.req.headers.get("is-personal") === "true"
					: !!input.isPersonal,
				owner: currentUser().id,
				createdAt: firstCapture.createdAt,
				captures: [firstCapture],
			};
			clips.set(gid, clip);
			await save();
			return json({ gid });
		}
		if (path === "/bulk-load-clip-metadata" && ctx.method === "PUT") {
			if (!Array.isArray(input.clipGids)) return bad();
			const candidates = input.clipGids.flatMap((gid: string) => {
				const clip = clips.get(gid);
				return clip ? [clip] : [];
			});
			const readable = await readableClips(candidates);
			return json({
				clips: Object.fromEntries(readable.map((clip) => [clip.gid, clipMetadata(clip)])),
			});
		}
		if (path === "/load-clip-metadata-for-source" && ctx.method === "PUT") {
			if (typeof input.sourceGid !== "string") return bad();
			const candidates = [...clips.values()].filter((clip) => clip.sourceGid === input.sourceGid);
			return json({ clips: (await readableClips(candidates)).map(clipMetadata) });
		}
		if (path === "/search-clips" && ctx.method === "PUT") {
			const query = input.andQueries ?? {};
			const source = query.clipSource?.sourceGidQueryString;
			const search = query.stringQuery?.queryString;
			if (search !== undefined && typeof search !== "string") return bad();
			const text = search?.replaceAll("*", "").toLowerCase();
			const candidates = [...clips.values()].filter(
				(clip) =>
					(!source || clip.sourceGid === source) &&
					(!text || `${clip.name} ${clip.description ?? ""}`.toLowerCase().includes(text)) &&
					(!query.clipType ||
						(Array.isArray(query.clipType)
							? query.clipType.includes(clip.type)
							: query.clipType === clip.type)) &&
					(!query.createdBy || clip.owner === query.createdBy),
			);
			const all = await readableClips(candidates);
			if (Array.isArray(input.sort)) {
				const sort = input.sort;
				all.sort((a, b) => {
					for (const entry of sort) {
						const delta = sortValue(a, entry?.field).localeCompare(sortValue(b, entry?.field));
						if (delta) return entry.order === "DESCENDING" ? -delta : delta;
					}
					return 0;
				});
			}
			const offset = Math.max(0, Math.trunc(Number(input.pageToken) || 0));
			const size = Math.min(100, Math.max(1, Math.trunc(Number(input.pageSize) || 25)));
			return json({
				clips: all.slice(offset, offset + size).map(clipMetadata),
				...(offset + size < all.length
					? { pageToken: String(offset + size) }
					: {}),
			});
		}
		if (path === "/get-clip-permissions" && ctx.method === "PUT") {
			if (!Array.isArray(input.clipGids)) return bad();
			const candidates = input.clipGids.flatMap((gid: string) => {
				const clip = clips.get(gid);
				return clip ? [clip] : [];
			});
			const readable = await readableClips(candidates);
			return json({
				permissions: Object.fromEntries(readable.map((clip) => [
					clip.gid,
					clip.owner === currentUser().id ? ["VIEW", "EDIT", "OWN"] : ["VIEW"],
				])),
			});
		}
		if (
			(path === "/edit-clips" || path === "/create-clip-versions") &&
			ctx.method === "PUT"
		) {
			if (!Array.isArray(input.requests) || !input.requests.length || input.requests.some((request) => !request || typeof request !== "object" || Array.isArray(request)))
				return bad();
			if (
				input.requests.some(
					(request: { clipGid?: string }) =>
						!request.clipGid || !clips.has(request.clipGid),
				)
			)
				return missing();
			if (
				input.requests.some(
					(request: { clipGid: string }) =>
						clips.get(request.clipGid)?.owner !== currentUser().id,
				)
			)
				return json(
					{
						errorCode: "PERMISSION_DENIED",
						errorName: "Clips:PermissionDenied",
					},
					403,
				);
			if (
				path === "/create-clip-versions" &&
				input.requests.some(
					(request: { media?: Media }) =>
						request.media &&
						(typeof request.media.media !== "string" ||
							typeof request.media.contentType !== "string"),
				)
			)
				return bad();
			const sourcesReadable = await Promise.all(input.requests.map(
				(request: { clipGid: string }) => {
					const clip = clips.get(request.clipGid);
					return clip ? canReadSource(clip.sourceGid) : false;
				},
			));
			if (!sourcesReadable.every(Boolean)) return missing();
			const updatedVersions: Record<string, string> = {};
			for (const request of input.requests) {
				const clip = clips.get(request.clipGid);
				if (!clip) return missing();
				if (clip.owner !== currentUser().id)
					return json(
						{
							errorCode: "PERMISSION_DENIED",
							errorName: "Clips:PermissionDenied",
						},
						403,
					);
				clip.modifiedAt = new Date().toISOString();
				if (path === "/create-clip-versions") {
					const item = capture(request);
					clip.captures.push(item);
					updatedVersions[clip.gid] = item.version;
				} else {
					if (typeof request.name === "string") clip.name = request.name;
					if (typeof request.description === "string")
						clip.description = request.description;
				}
			}
			await save();
			return json(path === "/create-clip-versions" ? { updatedVersions } : {});
		}
		if (path === "/source-has-restricted-view" && ctx.method === "PUT") {
			if (typeof input.sourceGid !== "string") return bad();
			const views = await kvGet<{
				entries: [string, { datasetRid?: string }][];
			}>("row-level-policy-service", "restricted-views");
			return json({
				hasRestrictedView:
					views?.entries.some(
						([rid, view]) =>
							rid === input.sourceGid || view.datasetRid === input.sourceGid,
					) ?? false,
			});
		}
		const clip = clips.get(input.clipGid);
		if (!clip || !(await canView(clip))) return missing();
		if (path === "/load-clip" && ctx.method === "PUT") {
			const item = input.version
				? clip.captures.find((item) => item.version === input.version)
				: clip.captures.at(-1);
			return item
				? json({
						clip: {
							...properties(clip),
							...item,
							properties: properties(clip),
							capture: captureDetails(clip, item),
						},
					})
				: missing();
		}
		if (path === "/list-capture-metadata" && ctx.method === "PUT") {
			const offset = Math.max(0, Number(input.pageToken) || 0);
			const size = Math.min(100, Math.max(1, Number(input.pageSize) || 25));
			return json({
				captures: clip.captures
					.slice(offset, offset + size)
					.map((item) => captureMetadata(clip, item)),
				...(offset + size < clip.captures.length
					? { nextPageToken: String(offset + size) }
					: {}),
			});
		}
		if (path === "/list-version-ids" && ctx.method === "PUT")
			return json({ versions: clip.captures.map((item) => item.version) });
		if (path === "/load-thumbnail" && ctx.method === "PUT") {
			const media = (
				input.version
					? clip.captures.find((item) => item.version === input.version)
					: clip.captures.at(-1)
			)?.media;
			return media?.contentType.startsWith("image/")
				? json({ thumbnail: media.media })
				: missing();
		}
		if (clip.owner !== currentUser().id)
			return json(
				{ errorCode: "PERMISSION_DENIED", errorName: "Clips:PermissionDenied" },
				403,
			);
		if (path === "/maybe-create-auth-token-for-clip" && ctx.method === "PUT") {
			const token = tokens.get(clip.gid) ?? crypto.randomUUID();
			tokens.set(clip.gid, token);
			await saveTokens();
			return json({ authToken: token });
		}
		if (path === "/revoke-auth-token-for-clip" && ctx.method === "PUT") {
			tokens.delete(clip.gid);
			await saveTokens();
			return json({});
		}
		if (path === "/refresh-clip" && ctx.method === "PUT") {
			const item = input.version
				? clip.captures.find((item) => item.version === input.version)
				: clip.captures.at(-1);
			return item?.media
				? json({
						...item.media,
						producerMetadata: item.producerMetadata,
						referencedGids: item.referencedGids,
					})
				: missing();
		}
		if (path === "/edit-imageless-capture" && ctx.method === "PUT") {
			const item = clip.captures.find((item) => item.version === input.version);
			if (!item) return missing();
			if (item.media) return bad();
			item.producerMetadata = input.producerMetadata;
			item.referencedGids = input.referencedGids;
			clip.modifiedAt = new Date().toISOString();
			await save();
			return json({});
		}
		if (path === "/update-is-personal" && ctx.method === "PUT") {
			if (typeof input.isPersonal !== "boolean") return bad();
			clip.isPersonal = input.isPersonal;
			clip.modifiedAt = new Date().toISOString();
			await save();
			return json({});
		}
		if (path === "/delete-clip" && ctx.method === "DELETE") {
			clips.delete(clip.gid);
			tokens.delete(clip.gid);
			await saveTokens();
			await save();
			return json({});
		}
		if (path === "/delete-capture" && ctx.method === "DELETE") {
			const index = clip.captures.findIndex(
				(item) => item.version === input.version,
			);
			if (index < 0) return missing();
			clip.captures.splice(index, 1);
			clip.modifiedAt = new Date().toISOString();
			await save();
			return json({});
		}
		return undefined;
	},
});
export const clipsApi = makeService("/api/clips");
export default makeService("/clips2/api/clips");

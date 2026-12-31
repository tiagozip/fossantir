import { kvGet, kvSet, pg, transaction } from "../db";
import { authorize, requireWrite } from "../lib/access";
import { conjureErrorResponse, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import { type Service, json } from "../router";
import { getBlob, putBlob } from "./blobster";

const prefix = "/blobster/api/attachments";
type Metadata = { filename: string; mimeType: string; size: number; owner: string; parentRids: string[] };
const namespace = "blobster-attachments";
const metadataOf = (rid: string) => kvGet<Metadata>(namespace, rid);
const visible = async (metadata: Metadata) => {
	if (metadata.owner === currentUser().id) return true;
	for (const parent of metadata.parentRids) if (byRid(parent) && (await authorize(parent)).allowed) return true;
	return false;
};
const missing = (rid: string) => resourceNotFound("Blobster:AttachmentNotFound", { attachmentRid: rid });
const service: Service = {
	name: "attachments",
	prefix,
	handle: async (ctx) => {
		const path = ctx.path.slice(prefix.length);
		if (ctx.method === "POST" && path === "/upload") {
			const filename = ctx.url.searchParams.get("filename");
			if (!filename?.trim()) return conjureErrorResponse("INVALID_ARGUMENT");
			const mimeType = ctx.url.searchParams.get("contentType") ?? "application/octet-stream";
			const bytes = new Uint8Array(await ctx.req.arrayBuffer());
			const attachmentRid = `ri.blobster.main.attachment.${crypto.randomUUID()}`;
			await putBlob(attachmentRid, bytes, mimeType);
			await kvSet(namespace, attachmentRid, { filename, mimeType, size: bytes.byteLength, owner: currentUser().id, parentRids: [] });
			return json({ attachmentRid });
		}
		if (ctx.method === "POST" && ["/bulk-metadata", "/bulk-parent"].includes(path)) {
			const body = await ctx.body();
			const ids = body?.attachments ?? body?.attachmentRids;
			if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !id.trim())) return conjureErrorResponse("INVALID_ARGUMENT");
			if (path === "/bulk-metadata") {
				const entries = await Promise.all(ids.map(async rid => {
					const metadata = await metadataOf(rid);
					if (!metadata || !(await visible(metadata))) return [];
					const { filename, mimeType, size, parentRids } = metadata;
					return [[rid, { filename, mimeType, size, parentRids }]];
				}));
				return json({ metadata: Object.fromEntries(entries.flat()) });
			}
			const parent = body?.parentRid ?? body?.parent;
			if (typeof parent !== "string" || !byRid(parent)) return conjureErrorResponse("INVALID_ARGUMENT");
			await requireWrite(parent);
			return transaction(async () => {
				const rids = [...new Set<string>(ids)];
				const rows = await pg`select key, value from kv where namespace = ${namespace} and key = any(${rids}::text[]) order by key for update`;
				const entries = new Map<string, Metadata>(rows.map(row => [row.key, row.value]));
				for (const rid of rids) if (entries.get(rid)?.owner !== currentUser().id) return missing(rid);
				for (const [rid, metadata] of entries) {
					if (!metadata.parentRids.includes(parent)) await kvSet(namespace, rid, { ...metadata, parentRids: [...metadata.parentRids, parent] });
				}
				return new Response(null, { status: 204 });
			});
		}
		if (ctx.method !== "GET" || !/^\/[^/]+$/.test(path)) return;
		const rid = decodeURIComponent(path.slice(1));
		const metadata = await metadataOf(rid);
		if (!metadata || !(await visible(metadata))) return missing(rid);
		const blob = await getBlob(rid);
		if (!blob) return missing(rid);
		return new Response(blob.bytes, { headers: { "content-type": "application/octet-stream", "x-content-type-options": "nosniff", "content-disposition": "attachment" } });
	},
};
export default service;

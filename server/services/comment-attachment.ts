import { authorize, requireWrite } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { json, type Service } from "../router";
import { getBlob, putBlob } from "./blobster";

const prefix = "/comments/api/v2";
const bucket = "ri.comments.main.bucket.attachments";
const limit = 10 * 1024 * 1024;
const missing = (attachmentLocator: string) => conjureErrorResponse("NOT_FOUND", "Default:NotFound", { attachmentLocator });

const blobKey = (resourceId: string, key: string) => `comment-attachment:${JSON.stringify([resourceId, key])}`;

export default {
	name: "comment-attachment",
	prefix,
	async handle({ method, path, body }) {
		const match = /^\/([^/]+)\/attachments(?:\/([^/]+))?$/.exec(path.slice(prefix.length));
		if (!match) return undefined;
		const resourceId = decodeURIComponent(match[1]);
		if (method === "POST" && !match[2]) {
			await requireWrite(resourceId);
			const input = await body();
			const { fileName, mediaType } = input ?? {};
			const encoded = input?.content;
			if (typeof fileName !== "string" || !fileName.trim() || typeof mediaType !== "string" ||
				!/^[-+.\w]+\/[-+.\w]+$/.test(mediaType) || typeof encoded !== "string" || encoded.length > Math.ceil(limit / 3) * 4)
				return conjureErrorResponse("INVALID_ARGUMENT");
			const data = Buffer.from(encoded, "base64");
			if (data.length > limit || data.toString("base64") !== encoded) return conjureErrorResponse("INVALID_ARGUMENT");
			const key = crypto.randomUUID();
			await putBlob(blobKey(resourceId, key), new Uint8Array(data), mediaType);
			return json({ locator: key });
		}
		if (method !== "GET" || !match[2]) return undefined;
		const locator = decodeURIComponent(match[2]);
		const locatorPrefix = `${bucket}/${resourceId}/`;
		const key = locator.startsWith(locatorPrefix) ? locator.slice(locatorPrefix.length) : locator;
		if (!/^[\da-f-]{36}$/.test(key) || !(await authorize(resourceId)).allowed) return missing(locator);
		const blob = await getBlob(blobKey(resourceId, key));
		if (!blob) return missing(locator);
		return new Response(blob.bytes, { headers: { "content-type": "application/octet-stream", "content-disposition": "attachment", "x-content-type-options": "nosniff" } });
	},
} satisfies Service;

import { kvGet, kvSet, pg } from "../db";
import { conjureErrorResponse } from "../lib/conjure";
import { json, type Service } from "../router";

const prefix = "/solution-design/api/diagram-review";
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "SolutionDesignDiagramReviewService:MessageNotFound" }, 404);

export default {
	name: "solution-design-review",
	prefix,
	async handle({ path, method, body, url }) {
		const match = /^\/([^/]+)(?:\/([^/]+))?$/.exec(path.slice(prefix.length));
		if (!match) return undefined;
		const namespace = `solution-design-review:${decodeURIComponent(match[1])}`;
		const key = match[2] && decodeURIComponent(match[2]);
		if (key === "message" && method === "POST") {
			const input = await body();
			if (typeof input?.content !== "string" || !["USER", "ASSISTANT"].includes(input.role)) return conjureErrorResponse("INVALID_ARGUMENT");
			const message = { categoryTags: [], relatedNodeRids: [], citations: [], ...input, messageId: crypto.randomUUID(), timestamp: new Date().toISOString() };
			await kvSet(namespace, message.messageId, message);
			return json({ message });
		}
		if (key && method === "GET") {
			const message = await kvGet(namespace, key);
			return message ? json({ message }) : missing();
		}
		if (!key && method === "GET") {
			const start = Number(url.searchParams.get("pageToken") ?? 0);
			const size = Number(url.searchParams.get("pageSize") ?? 100);
			if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(size) || size < 1 || size > 1000) return conjureErrorResponse("INVALID_ARGUMENT");
			const rows = await pg`select value from kv where namespace=${namespace} order by updated_at, key limit ${size+1} offset ${start}`;
			return json({ messages: rows.slice(0,size).map(row => row.value), nextPageToken: rows.length > size ? String(start+size) : null });
		}
		if (method === "DELETE") {
			if (!key) await pg`delete from kv where namespace=${namespace}`;
			else if (!(await pg`delete from kv where namespace=${namespace} and key=${key} returning key`).length) return missing();
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;

import { createHash } from "node:crypto";
import { authorize } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { json, type Service } from "../router";
import { resolvedEntities } from "./fossantir-entity-resolution";
import { objectTypes } from "./phonograph2-objects";

const identifier = (ref: { type: string; pk: string }) =>
	`ri.phonograph2-objects.main.object.${ref.type}.${encodeURIComponent(ref.pk)}`;

const service = {
	name: "ResolutionService",
	prefix: "/ai-fde/api/resolution",
	async handle(ctx) {
		const path = ctx.path.slice(service.prefix.length);
		if (ctx.method !== "POST" || !["/synonyms", "/synonyms-page"].includes(path)) return undefined;
		const body = await ctx.body();
		if (!Array.isArray(body?.objectIdentifiers) || body.objectIdentifiers.length > 10000 || body.objectIdentifiers.some((id: unknown) => typeof id !== "string" || !id.length)) return conjureErrorResponse("INVALID_ARGUMENT");
		const ids = [...new Set<string>(body.objectIdentifiers)];
		const paged = path === "/synonyms-page";
		const size = paged ? body.pageSize ?? 100 : ids.length;
		if (paged && (!Number.isInteger(size) || size < 1 || size > 1000)) return conjureErrorResponse("INVALID_ARGUMENT");
		const digest = createHash("sha256").update(JSON.stringify(ids)).digest("hex");
		let offset = 0;
		if (paged && body.pageToken != null) {
			try {
				const token = JSON.parse(Buffer.from(body.pageToken, "base64url").toString());
				if (token.digest !== digest || !Number.isInteger(token.offset) || token.offset < 0 || token.offset >= ids.length) return conjureErrorResponse("INVALID_ARGUMENT");
				offset = token.offset;
			} catch {
				return conjureErrorResponse("INVALID_ARGUMENT");
			}
		}
		const index = new Map<string, string[]>();
		const types = objectTypes();
		for (const entity of await resolvedEntities()) {
			const members = [];
			for (const ref of entity.members) {
				const type = types.find((entry) => entry.id === ref.type);
				if (!type || !(await authorize(type.datasetRid)).allowed) continue;
				members.push(identifier(ref));
			}
			for (const member of members) index.set(member, members);
		}
		const resolvedIdentifiers = ids.slice(offset, offset + size).map((objectIdentifier) => ({ objectIdentifier, synonymousIdentifiers: index.get(objectIdentifier) ?? [objectIdentifier] }));
		const next = offset + size;
		return json({ resolvedIdentifiers, ...(paged && next < ids.length ? { nextPageToken: Buffer.from(JSON.stringify({ digest, offset: next })).toString("base64url") } : {}) });
	},
} satisfies Service;

export default service;

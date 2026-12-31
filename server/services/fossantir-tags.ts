import { readabilityFor, requireWrite } from "../lib/access";
import { resources } from "../lib/store";
import { json, type Service } from "../router";

const tags = new Map<string, Set<string>>();
const prefix = "/fossantir/api/tags";

export default {
	name: "fossantir-tags",
	prefix,
	async handle(ctx) {
		const path = ctx.path.slice(prefix.length);
		if (path === "" || path === "/") {
			if (ctx.method !== "GET") {
				return json(
					{ error: "method not allowed" },
					{ status: 405, headers: { Allow: "GET" } },
				);
			}
			const readable = await readabilityFor();
			return json(
				resources
					.filter((resource) => readable(resource.rid))
					.map((resource) => ({
						rid: resource.rid,
						tags: [...(tags.get(resource.rid) ?? [])],
					})),
			);
		}
		if (!/^\/[^/]+$/.test(path))
			return json({ error: "not found" }, { status: 404 });
		const rid = (() => {
			try {
				return decodeURIComponent(path.slice(1));
			} catch {
				return null;
			}
		})();
		if (rid === null)
			return json({ error: "invalid resource rid" }, { status: 400 });
		if (!resources.some((resource) => resource.rid === rid)) {
			return json({ error: "resource not found" }, { status: 404 });
		}
		if (ctx.method === "GET")
			return json({ rid, tags: [...(tags.get(rid) ?? [])] });
		if (ctx.method !== "POST") {
			return json(
				{ error: "method not allowed" },
				{ status: 405, headers: { Allow: "GET, POST" } },
			);
		}
		await requireWrite(rid);
		const body = await ctx.body();
		if (typeof body?.tag !== "string" || !body.tag.trim()) {
			return json({ error: "tag must be a non-empty string" }, { status: 400 });
		}
		const resourceTags = tags.get(rid) ?? new Set<string>();
		resourceTags.add(body.tag.trim());
		tags.set(rid, resourceTags);
		return json({ rid, tags: [...resourceTags] });
	},
} satisfies Service;

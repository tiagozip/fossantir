import { requireWrite } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { byRid, flush } from "../lib/store";
import type { Service } from "../router";

const service: Service = {
	name: "descriptions",
	prefix: "/compass/api/batch/descriptions",
	handle: async ({ method, path, body }) => {
		if (method !== "POST" || path !== service.prefix) return undefined;
		const request = await body();
		const patches = request?.descriptions ?? request?.patches ?? request;
		if (!patches || typeof patches !== "object" || !Object.keys(patches).length)
			return invalidArgument("Default:InvalidArgument", {});
		const entries = Array.isArray(patches)
			? patches.map((patch) => [patch?.rid, patch] as const)
			: Object.entries(patches);
		for (const [rid, patch] of entries) {
			if (typeof rid !== "string" || !byRid(rid))
				return resourceNotFound("Compass:NotFound", { rid });
			if (patch !== null && ((typeof patch !== "object" && typeof patch !== "string") || Array.isArray(patch)))
				return invalidArgument("Default:InvalidArgument", { rid });
			const description = typeof patch === "string" ? patch : patch?.description;
			if (description != null && typeof description !== "string")
				return invalidArgument("Default:InvalidArgument", { rid });
			if (patch?.longDescription != null && typeof patch.longDescription !== "string")
				return invalidArgument("Default:InvalidArgument", { rid });
		}
		await requireWrite(...entries.map(([rid]) => rid));
		for (const [rid, patch] of entries) {
			const resource = byRid(rid)!;
			if (patch === null || typeof patch === "string" || Object.hasOwn(patch, "description"))
				resource.description = (typeof patch === "string" ? patch : patch?.description) ?? undefined;
			if (patch && Object.hasOwn(patch, "longDescription")) resource.longDescription = patch.longDescription ?? undefined;
			resource.updatedAt = new Date().toISOString();
		}
		await flush();
		return new Response(null, { status: 204 });
	},
};

export default service;

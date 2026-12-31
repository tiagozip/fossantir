import { kvGet, kvSet } from "../db";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/resource-policy-manager/api/enrollment-resources";
const namespace = "enrollment-queue-limits";

export default {
	name: "enrollment-resources",
	prefix,
	async handle({ path, method, body }) {
		const match = path.slice(prefix.length).match(/^\/([^/]+)\/queues\/limits$/);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		if (method === "GET") return json({ limit: (await kvGet<Record<string, unknown>>(namespace, rid)) ?? null });
		if (method === "PUT") {
			if (!currentUser().isAdmin) return permissionDenied();
			const input = (await body()) as { limit?: Record<string, unknown> };
			if (!input?.limit || typeof input.limit !== "object" || Array.isArray(input.limit))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			await kvSet(namespace, rid, input.limit);
			return json({ limit: input.limit });
		}
		return undefined;
	},
} satisfies Service;

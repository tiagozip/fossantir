import { kvGet, kvSet } from "../db";
import { isAdminCaller } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { byRid } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/enrollments";
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: {} }, 400);
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: {} }, 404);

export default {
	name: "model-enrollment-management",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		const objective = rest.match(/^\/objective\/([^/]+)\/replicaProfiles$/);
		if (objective && method === "GET") {
			const resource = byRid(decodeURIComponent(objective[1]));
			if (resource?.type !== "modeling-objective") return missing();
			const seen = new Set<string>();
			const ownerEnrollment = (rid: string): string => {
				if (seen.has(rid)) return enrollmentRid;
				seen.add(rid);
				const owner = byRid(rid) as (ReturnType<typeof byRid> & { enrollmentRid?: string });
				if (owner?.enrollmentRid) return owner.enrollmentRid;
				return owner?.parent ? ownerEnrollment(owner.parent) : enrollmentRid;
			};
			return json(await kvGet("model-enrollment-management", `${ownerEnrollment(resource.rid)}:replicaProfiles`) ?? {});
		}
		const match = rest.match(/^\/enrollment\/([^/]+)\/(configuration|replicaProfiles)$/);
		if (!match) return undefined;
		const key = `${decodeURIComponent(match[1])}:${match[2]}`;
		if (method === "GET") return json(await kvGet("model-enrollment-management", key) ?? {});
		if (method !== "PUT") return undefined;
		if (!isAdminCaller()) return permissionDenied();
		const input: unknown = await body();
		if (input === null || typeof input !== "object") return invalid();
		await kvSet("model-enrollment-management", key, input);
		return new Response(null, { status: 204 });
	},
} satisfies Service;

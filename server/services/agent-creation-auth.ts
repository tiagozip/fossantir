import { kvGet, kvSet } from "../db";
import { invalidArgument, permissionDenied, endpointNotFound } from "../lib/conjure";
import { listOrganizations } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const namespace = "agent-creation-auth";
const read = async () => (await kvGet<Record<string, boolean>>(namespace, "organizations")) ?? {};

const service = (name: string, prefix: string): Service => ({
	name,
	prefix,
	handle: async ({ method, path, body }) => {
		const rest = path.slice(prefix.length);
		const match = /^\/auth-status\/([^/]+)$/.exec(rest);
		if (match && method === "GET") {
			const organizations = await read();
			const rid = decodeURIComponent(match[1]);
			return json({ isChangingAuthAllowed: currentUser().isAdmin, isCurrentlyUsingOldAuth: organizations[rid] ?? false });
		}
		if (method === "POST" && (rest === "/auth-against-coordinator-rid" || rest === "/auth-against-organization-rid")) {
			if (!currentUser().isAdmin) return permissionDenied();
			const rid = await body();
			if (typeof rid !== "string" || !listOrganizations().some((org) => org.rid === rid)) return invalidArgument(undefined, { message: "unknown organization" });
			const organizations = await read();
			organizations[rid] = rest === "/auth-against-coordinator-rid";
			await kvSet(namespace, "organizations", organizations);
			return json({});
		}
		return endpointNotFound("AgentCreationAuthToggleService", method, path);
	},
});

export const magritteAgentCreationAuth = service(
	"magritte-agent-creation-auth",
	"/magritte-coordinator/api/agent-creation-auth",
);

export default service("agent-creation-auth", "/ai-fde/api/agent-creation-auth");

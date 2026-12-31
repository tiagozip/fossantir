import { kvGet } from "../db";
import { randomBytes } from "node:crypto";
import { putCredential } from "../lib/credentials";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefixes = ["/magritte-coordinator/api/bootvisor", "/ai-fde/api/bootvisor"];
const prefix = prefixes[0];
const svc: Service = {
	name: "bootvisor-token",
	prefix,
	handle: async ({ path, method }) => {
		const activePrefix = prefixes.find((candidate) => path.startsWith(`${candidate}/`));
		const match = activePrefix ? path.slice(activePrefix.length).match(/^\/([^/]+)\/token$/) : null;
		if (!match || method !== "GET") return undefined;
		if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		const agentId = decodeURIComponent(match[1]);
		const agents = (await kvGet<Array<{ rid: string }>>("magritte-coordinator", "agents")) ?? [];
		if (!agents.some((agent) => agent.rid === agentId)) return json({ errorCode: "NOT_FOUND", errorName: "Magritte:AgentNotFound", parameters: { agentRid: agentId } }, 404);
		const token = randomBytes(32).toString("base64url");
		await putCredential("bootvisor-coordinator-token", agentId, { token, issuedAt: new Date().toISOString() });
		return json({ token });
	},
};
export default svc;

export const aiFdeBootvisorToken: Service = {
	...svc,
	name: "ai-fde-bootvisor-token",
	prefix: prefixes[1],
};

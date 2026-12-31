import { kvGet } from "../db";
import { authorize, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { extensionSupported, localExtensionRelease } from "../lib/local-extension";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/code/api/local-dev-access";
type Settings = { enabled?: boolean; mcpEnabled?: boolean; allowDataAccess?: boolean };
const allowed = (value: Record<string, unknown> = {}) => json({ type: "allowed", allowed: value });
const denied = (reason: string) => json({ type: "denied", denied: { reason } });
const settings = async () => ({ enabled: true, mcpEnabled: true, allowDataAccess: currentUser().isAdmin, ...(await kvGet<Settings>("local-dev-access", "settings")), ...(await kvGet<Settings>("local-dev-access", `user:${currentUser().id}`)) });

const repositoryAccess = async (rid: string) => {
	const config = await settings();
	if (!config.enabled) return "LOCAL_DEVELOPMENT_DISABLED";
	const repository = byRid(rid);
	if (repository?.type !== "code-repository") return "REPOSITORY_NOT_FOUND";
	const decision = await authorize(repository.rid, WRITE);
	return decision.allowed ? undefined : "INSUFFICIENT_PERMISSIONS";
};

export default {
	name: "codeLocalDevAccess",
	prefix,
	async handle({ path, method, url }) {
		if (method !== "GET") return undefined;
		const rest = path.slice(prefix.length);
		if (rest === "/palantir-mcp" || rest === "/palantir-mcp/v2") {
			const config = await settings();
			if (!config.enabled || !config.mcpEnabled) return denied("MCP_DISABLED");
			return allowed(rest.endsWith("/v2") ? { allowDataAccess: config.allowDataAccess } : {});
		}
		const match = /^\/(refresh-token|preview|extension)\/([^/]+)$/.exec(rest);
		if (!match) return undefined;
		const reason = await repositoryAccess(decodeURIComponent(match[2]));
		if (reason) return denied(reason);
		if (match[1] !== "extension") return allowed();
		const release = await localExtensionRelease();
		const version = url.searchParams.get("version");
		if (!release || !version || !extensionSupported(version, release)) return denied("UNSUPPORTED_EXTENSION_VERSION");
		return allowed();
	},
} satisfies Service;

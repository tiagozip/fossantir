import { kvGet, kvSet } from "../db";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { settingsOf, setSetting } from "../lib/code-repo";
import { json, type Service } from "../router";

type Config = { repositoryRid: string; owner: string; sourceRid?: string; request: Record<string, unknown> };
const prefix = "/code-assist-proxy/api";
const configs = async () => (await kvGet<Record<string, Config>>("external-transforms-config", "repositories")) ?? {};
const ownerOf = (req: Request) => {
	const user = currentUser();
	const delegate = req.headers.get("On-Behalf-Of");
	if (!delegate || delegate === user.id) return user.id;
	return user.isAdmin ? delegate : undefined;
};
const repositoryFrom = (input: Record<string, unknown>) => {
	const nested = input.repository;
	return input.repositoryRid ?? (nested && typeof nested === "object" && "rid" in nested ? nested.rid : undefined) ?? input.sourceRepositoryRid;
};

export default {
	name: "externalTransformsConfig",
	prefix,
	handle: async ({ path, method, body, req }) => {
		const rest = path.slice(prefix.length);
		if (rest === "/external-transforms-preview-config/enabled" && method === "GET")
			return json(Object.keys(await configs()).length > 0);
		const enabled = rest.match(/^\/external-transforms-preview-config\/v2\/enabled\/([^/]+)$/);
		if (enabled && method === "GET") {
			const rid = decodeURIComponent(enabled[1]);
			const config = (await configs())[rid];
			return json(!!config && (settingsOf(rid) as { isEnabledByDefault?: boolean }).isEnabledByDefault !== false);
		}
		const setup = "/external-transforms-preview-config/setup-external-transform";
		const sourceSetup = "/external-transforms-preview-config/setup-source-external-transform";
		if (method === "POST" && (rest === setup || rest === sourceSetup)) {
			const input = (await body()) as Record<string, unknown>;
			const repositoryRid = repositoryFrom(input ?? {});
			if (typeof repositoryRid !== "string" || !repositoryRid)
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			const sourceRid = typeof input.sourceRid === "string" ? input.sourceRid : undefined;
			const owner = ownerOf(req);
			if (!owner) return permissionDenied();
			const current = await configs();
			current[repositoryRid] = { repositoryRid, owner, ...(sourceRid ? { sourceRid } : {}), request: input };
			await kvSet("external-transforms-config", "repositories", current);
			await setSetting(repositoryRid, "isEnabledByDefault", true);
			return json({ repositoryRid, enabled: true, ...(sourceRid ? { sourceRid } : {}) });
		}
		if (rest === setup && method === "DELETE") {
			const owner = ownerOf(req);
			if (!owner) return permissionDenied();
			const current = await configs();
			const removed = Object.values(current).filter((entry) => entry.owner === owner);
			for (const entry of removed) {
				delete current[entry.repositoryRid];
				await setSetting(entry.repositoryRid, "isEnabledByDefault", false);
			}
			await kvSet("external-transforms-config", "repositories", current);
			return json({ removedRepositoryRids: removed.map((entry) => entry.repositoryRid) });
		}
		return undefined;
	},
} satisfies Service;

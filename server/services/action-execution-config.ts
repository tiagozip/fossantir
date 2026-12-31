import { kvGet, kvSet } from "../db";
import { invalidArgument, permissionDenied, endpointNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { isRecord } from "../lib/ai-fde-store";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";
import { getFunctionRecord } from "./function-registry";

type Settings = {
	allowlistedFunctions: string[];
	publishRepos: string[];
	marketplaceInstallProjects: string[];
};
const prefix = "/ai-fde/api/action-execution-config";
const empty = (): Settings => ({ allowlistedFunctions: [], publishRepos: [], marketplaceInstallProjects: [] });
const fields = {
	"allowlisted-functions": "allowlistedFunctions",
	"publish-repos": "publishRepos",
	"marketplace-install-projects": "marketplaceInstallProjects",
} as const;
const namespace = "action-execution-config";
const read = async () => (await kvGet<Record<string, Settings>>(namespace, "namespaces")) ?? {};

export default {
	name: "action-execution-config",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		const settings = await read();
		const allowed = /^\/allowed\/([^/]+)$/.exec(rest);
		if (allowed && method === "GET") {
			const rid = decodeURIComponent(allowed[1]);
			const record = getFunctionRecord(rid);
			const external = record?.externalId;
			const source = isRecord(external) && isRecord(external[external.type as string]) ? external[external.type as string] : {};
			return json(Object.values(settings).some((entry) => entry.allowlistedFunctions.includes(rid) || (isRecord(source) && entry.publishRepos.includes(String(source.repositoryRid)))));
		}
		const repository = /^\/repositories\/([^/]+)$/.exec(rest);
		if (repository && method === "GET") {
			const repositoryRid = decodeURIComponent(repository[1]);
			const resource = byRid(repositoryRid);
			return json({ repositoryRid, name: resource?.name, namespaceRids: Object.entries(settings).filter(([, entry]) => entry.publishRepos.includes(repositoryRid)).map(([rid]) => rid), canExecuteActions: Object.values(settings).some((entry) => entry.publishRepos.includes(repositoryRid)) });
		}
		const match = /^\/namespaces\/([^/]+)\/(settings|allowlisted-functions|publish-repos|marketplace-install-projects)$/.exec(rest);
		if (!match) return endpointNotFound("ActionExecutionConfigService", method, path);
		const rid = decodeURIComponent(match[1]);
		const entry = settings[rid] ?? empty();
		if (match[2] === "settings" && method === "GET") return json(entry);
		if (match[2] === "settings" || !["POST", "DELETE"].includes(method)) return endpointNotFound("ActionExecutionConfigService", method, path);
		if (!currentUser().isAdmin) return permissionDenied();
		const field = fields[match[2] as keyof typeof fields];
		const raw = await body();
		const values = Array.isArray(raw) ? raw : isRecord(raw) ? raw[field] ?? raw.rids : undefined;
		if (!Array.isArray(values) || values.some((value) => typeof value !== "string" || !value.trim())) return invalidArgument(undefined, { message: "rids must be an array of nonempty strings" });
		entry[field] = method === "POST" ? [...new Set([...entry[field], ...values])] : entry[field].filter((value) => !values.includes(value));
		settings[rid] = entry;
		await kvSet(namespace, "namespaces", settings);
		return json({});
	},
} satisfies Service;

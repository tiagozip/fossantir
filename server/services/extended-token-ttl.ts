import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { endpointNotFound, invalidArgument, permissionDenied } from "../lib/conjure";
import { type Handler, json, type Service } from "../router";

type Settings = {
	allowlistedFunctions: string[];
	publishRepos: string[];
	marketplaceInstallProjects: string[];
};
const fields = {
	"allowlisted-functions": "allowlistedFunctions",
	"publish-repos": "publishRepos",
	"marketplace-install-projects": "marketplaceInstallProjects",
} as const;
const empty = (): Settings => ({
	allowlistedFunctions: [],
	publishRepos: [],
	marketplaceInstallProjects: [],
});
const namespace = "extended-token-ttl";
const handle: Handler = async ({ path, method, body }) => {
	const match = path.match(/\/extended-token-ttl\/namespaces\/([^/]+)\/(settings|allowed\/[^/]+|allowlisted-functions|publish-repos|marketplace-install-projects)$/);
	if (!match) return undefined;
	const rid = decodeURIComponent(match[1]);
	const action = match[2];
	if (method === "GET") {
		const settings = (await kvGet<Settings>(namespace, rid)) ?? empty();
		if (action === "settings") return json(settings);
		if (action.startsWith("allowed/"))
			return json(settings.allowlistedFunctions.includes(decodeURIComponent(action.slice(8))));
	}
	if ((method === "POST" || method === "DELETE") && action in fields) {
		if (!currentUser().isAdmin) return permissionDenied();
		const input = await body();
		if (!Array.isArray(input) || input.some((value) => typeof value !== "string" || !value.trim()))
			return invalidArgument(undefined, { message: "expected a list of resource identifiers" });
		const field = fields[action as keyof typeof fields];
		await migrate();
		await transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${`${namespace}:${rid}`}))`;
			const settings = (await kvGet<Settings>(namespace, rid)) ?? empty();
			settings[field] = method === "POST"
				? [...new Set([...settings[field], ...input])]
				: settings[field].filter((value) => !input.includes(value));
			await kvSet(namespace, rid, settings);
		});
		return new Response(null, { status: 204 });
	}
	return endpointNotFound("ExtendedTokenTtlConfigService", method, path);
};
const service: Service = {
	name: "extended-token-ttl",
	prefix: "/ai-fde/api/extended-token-ttl",
	handle,
};
export default service;

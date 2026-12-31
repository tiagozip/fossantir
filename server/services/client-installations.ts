import { kvGet, kvSet } from "../db";
import { organizationsOf } from "../lib/access";
import { currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { clients } from "./third-party-applications";
import { type Ctx, json, type Service } from "../router";

type Installation = {
	clientId: string;
	organizationRid: string;
	installation: Record<string, unknown>;
};
const clientFor = (clientId: string) =>
	clients.get(clientId) ?? [...clients.values()].find((entry) => entry.clientId === clientId);
const view = (item: Installation) => {
	const client = clientFor(item.clientId);
	if (!client) return undefined;
	const { clientSecret: _secret, ...metadata } = client;
	return { client: { ...metadata, id: client.clientId }, installation: item.installation };
};
const namespace = "multipass-client-installations";
const key = (org: string, client: string) => `${org}:${client}`;
const load = async (): Promise<Record<string, Installation>> =>
	(await kvGet<Record<string, Installation>>(namespace, "installations")) ?? {};
const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
const missing = (clientId: string) => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { clientId } }, 404);

export default {
	name: "client-installations",
	prefix: "/multipass/api",
	async handle({ path, method, url, body }: Ctx) {
		const rest = path.slice("/multipass/api".length);
		const match = /^\/client-installations(?:\/([^/]+))?$/.exec(rest);
		if (!match) return undefined;
		const clientId = match[1] ? decodeURIComponent(match[1]) : undefined;
		const organizationRid = url.searchParams.get("organizationRid") ?? "default";
		const memberships = organizationsOf(currentUser().id);
		if (organizationRid !== "default" && memberships.length && !memberships.includes(organizationRid)) return denied();
		const all = await load();
		if (!clientId && method === "GET")
			return json(Object.values(all).filter((item) => item.organizationRid === organizationRid).map(view).filter((item) => item !== undefined));
		if (!clientId) return undefined;
		const id = key(organizationRid, clientId);
		if (method !== "GET" && !hasCurrentOrganizationRole("organization-application-builder")) return denied();
		if (method === "GET") {
			const result = all[id] && view(all[id]);
			return result ? json(result) : missing(clientId);
		}
		if (method === "DELETE") {
			if (!all[id]) return missing(clientId);
			delete all[id];
			await kvSet(namespace, "installations", all);
			return json({});
		}
		if (method !== "PUT") return undefined;
		const request = await body();
		if (!request || typeof request !== "object" || Array.isArray(request))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const installation = { ...all[id]?.installation, ...request, organizationRid, clientId };
		const item = { clientId, organizationRid, installation };
		const result = view(item);
		if (!result) return missing(clientId);
		all[id] = item;
		await kvSet(namespace, "installations", all);
		return json(result);
	},
} satisfies Service;

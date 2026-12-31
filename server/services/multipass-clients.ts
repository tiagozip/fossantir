import { currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { org } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { clients, findInboundClient, saveClients } from "./third-party-applications";

const prefix = "/multipass/api/clients";
const legacyOrganizationRid = "ri.multipass..organization.fossantir";
const normalizeOrganizationRid = (rid: unknown) =>
	rid === legacyOrganizationRid || rid == null ? org.rid : rid;
const error = (status: number, errorCode: string) =>
	json({ errorCode, errorName: `Default:${status === 404 ? "NotFound" : status === 403 ? "PermissionDenied" : "InvalidArgument"}` }, status);
const visible = (client: Record<string, unknown>) =>
	currentUser().isAdmin || client.ownerId === currentUser().id;
const mayCreateClients = () =>
	hasCurrentOrganizationRole("organization-application-builder");
const requestedGrants = (input: Record<string, unknown>) =>
	Array.isArray(input.grantTypes) ? input.grantTypes.map(String) : [];
export const visibleInboundClients = () => [...clients.values()].filter(visible);
export const localInboundClients = () => visibleInboundClients().filter(
	(client) => normalizeOrganizationRid(client.organizationRid) === org.rid,
);
export const inboundClientGraphView = (client: Record<string, unknown>) => ({
	__typename: "OAuthClient",
	_id: Buffer.from(`fossantir:OAuthClient:${client.clientId}`).toString("base64"),
	id: client.clientId,
	name: client.displayName ?? client.name ?? client.clientId,
	description: client.description ?? "",
	logoUrl: client.logoUri ?? null,
	hasThirdPartyApplication: Boolean(client.applicationRid),
});
const view = ({ clientSecret: _secret, ...client }: Record<string, unknown>) => ({
	...client,
	client: {
		id: client.clientId,
		name: client.displayName ?? client.name,
		description: client.description ?? null,
		logoUrl: client.logoUri ?? null,
	},
	clientSettings: {
		type: client.clientType ?? "PUBLIC",
		grantTypes: client.grantTypes ?? [],
		redirectUris: client.redirectUris ?? [],
		allowedOrganizations: Array.isArray(client.allowedOrganizationRids)
			? client.allowedOrganizationRids.map((rid) => ({ rid }))
			: [],
		roleGrants: client.roleGrants ?? {},
	},
});
const secret = () => `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");
const stringArray = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => typeof item === "string");
const grantsObject = (value: unknown) =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const valid = (input: Record<string, unknown> | null | undefined) =>
	!!input && typeof input === "object" && !Array.isArray(input) && typeof input.displayName === "string" && input.displayName.trim().length > 0 &&
	(input.redirectUris === undefined || (Array.isArray(input.redirectUris) && input.redirectUris.every((uri) => typeof uri === "string" && URL.canParse(uri)))) &&
	(input.grantTypes === undefined || (Array.isArray(input.grantTypes) && input.grantTypes.every((grant) => ["AUTHORIZATION_CODE", "REFRESH_TOKEN", "CLIENT_CREDENTIALS"].includes(grant)))) &&
	(input.clientType === undefined || ["PUBLIC", "CONFIDENTIAL"].includes(String(input.clientType))) &&
	(input.allowedOrganizationRids === undefined || stringArray(input.allowedOrganizationRids)) &&
	(input.roleGrants === undefined || grantsObject(input.roleGrants)) &&
	(input.organizationRid === undefined || (typeof input.organizationRid === "string" && input.organizationRid.length > 0));
const fields = (input: Record<string, unknown>) => Object.fromEntries(
	["displayName", "description", "logoUri", "clientType", "redirectUris", "grantTypes", "allowedOrganizationRids", "roleGrants"].filter((key) => input[key] !== undefined).map((key) => [key, input[key]]),
);

export default {
	name: "multipass-clients",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const organization = /^\/organization\/([^/]+)(\/configuration)?$/.exec(path);
		const personal = /^\/personal(?:\/([^/]+))?$/.exec(path);
		const all = visibleInboundClients;
		if (ctx.method === "POST" && (path === "" || path === "/personal")) {
			const input = await ctx.body();
			if (!valid(input)) return error(400, "INVALID_ARGUMENT");
			if (!mayCreateClients() && (path === "" || requestedGrants(input).includes("CLIENT_CREDENTIALS")))
				return error(403, "PERMISSION_DENIED");
			const clientId = crypto.randomUUID();
			const rid = `ri.multipass.main.oauth2-client.${clientId}`;
			const client = {
				...fields(input), rid, clientId, clientSecret: secret(),
				organizationRid: ctx.url.searchParams.get("organizationRid") ?? input.organizationRid ?? org.rid,
				ownerId: currentUser().id, isPersonal: path === "/personal",
				redirectUris: input.redirectUris ?? [], grantTypes: input.grantTypes ?? ["AUTHORIZATION_CODE"],
				roleGrants: input.roleGrants ?? {}, createdAt: new Date().toISOString(),
			};
			clients.set(rid, client);
			await saveClients();
			return json(client);
		}
		if (ctx.method === "POST" && path === "/batch") {
			const input = await ctx.body();
			const ids = Array.isArray(input) ? input : input?.clientIds;
			if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return error(400, "INVALID_ARGUMENT");
			return json(Object.fromEntries(all().filter((client) => ids.includes(client.clientId)).map((client) => [String(client.clientId), view(client)])));
		}
		if (ctx.method === "GET" && (path === "" || personal || organization)) {
			const routeRid = organization?.[1] ?? personal?.[1];
			const organizationRid = routeRid ? decodeURIComponent(routeRid) : ctx.url.searchParams.get("organizationRid");
			const selected = all().filter((client) =>
				(!organizationRid || normalizeOrganizationRid(client.organizationRid) === normalizeOrganizationRid(organizationRid)) &&
				(!personal || (client.isPersonal === true && client.ownerId === currentUser().id)),
			);
			if (organization?.[2]) return json({ organizationRid, clientCount: selected.length, personalClientCount: selected.filter((client) => client.isPersonal).length, allowedGrantTypes: [...new Set(selected.flatMap((client) => stringArray(client.grantTypes) ? client.grantTypes : []))] });
			if (!routeRid) return json(selected.map(view));
			const size = Number(ctx.url.searchParams.get("pageSize") ?? 100);
			const offset = Number(ctx.url.searchParams.get("pageToken") ?? 0);
			if (!Number.isInteger(size) || size < 1 || size > 1000 || !Number.isInteger(offset) || offset < 0) return error(400, "INVALID_ARGUMENT");
			return json({ values: selected.slice(offset, offset + size).map(view), ...(offset + size < selected.length ? { nextPageToken: String(offset + size) } : {}) });
		}
		const match = /^\/([^/]+)(?:\/(role-grants|rotateSecret))?$/.exec(path);
		if (!match || !["GET", "PUT", "DELETE"].includes(ctx.method)) return undefined;
		if (match[2] && ctx.method !== "PUT") return undefined;
		const client = findInboundClient(decodeURIComponent(match[1]));
		if (!client) return error(404, "NOT_FOUND");
		if (!visible(client)) return error(403, "PERMISSION_DENIED");
		if (ctx.method === "GET" && !match[2]) return json(view(client));
		if (ctx.method === "DELETE" && !match[2]) {
			clients.delete(client.rid);
			await saveClients();
			return new Response(null, { status: 204 });
		}
		if (ctx.method !== "PUT") return undefined;
		if (match[2] === "rotateSecret") {
			client.clientSecret = secret();
			await saveClients();
			return json({ clientId: client.clientId, clientSecret: client.clientSecret });
		}
		const input = await ctx.body();
		if (match[2] === "role-grants") {
			if (!input || typeof input !== "object" || Array.isArray(input)) return error(400, "INVALID_ARGUMENT");
			const roleGrants = Object.hasOwn(input, "roleGrants") ? input.roleGrants : input;
			if (!grantsObject(roleGrants)) return error(400, "INVALID_ARGUMENT");
			client.roleGrants = roleGrants;
		} else {
			if (!valid(input)) return error(400, "INVALID_ARGUMENT");
			const existing = stringArray(client.grantTypes) ? client.grantTypes : [];
			const added = requestedGrants(input).filter((grant) => !existing.includes(grant));
			if (!mayCreateClients() && added.includes("CLIENT_CREDENTIALS"))
				return error(403, "PERMISSION_DENIED");
			Object.assign(client, fields(input));
		}
		client.updatedAt = new Date().toISOString();
		await saveClients();
		return json(view(client));
	},
} satisfies Service;

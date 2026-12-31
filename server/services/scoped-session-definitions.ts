import { randomUUID } from "node:crypto";
import { kvGet, kvSet, pg } from "../db";
import { organizationsOf } from "../lib/access";
import { resolvePrincipal } from "../lib/authz";
import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { org } from "../lib/store";
import { json, type Service } from "../router";

export type ScopedDefinition = {
	id: string;
	organizationRid: string;
	displayName: string;
	groupIds: string[];
	[key: string]: unknown;
};

export const definitionNamespace = "scoped-session-definition";
export const selectionNamespace = "scoped-session-selection";
export const selectionKey = () => currentUser().sessionId ?? currentUser().tokenId ?? currentUser().id;
export type Selection = { type: "unscoped"; unscoped: Record<string, never> } | { type: "definition"; definition: { scopedSessionDefinitionId: string } }; 
export const readSelection = async (): Promise<Selection> => (await kvGet<Selection>(selectionNamespace, selectionKey())) ?? { type: "unscoped", unscoped: {} };
export const getDefinition = (id: string) =>
	kvGet<ScopedDefinition>(definitionNamespace, id);

export const listDefinitions = async (organizationRid = org.rid) => {
	await kvGet(definitionNamespace, "");
	const rows = await pg`select value from kv where namespace = ${definitionNamespace} and value->>'organizationRid' = ${organizationRid} order by key`;
	return rows.map((row) => row.value as ScopedDefinition);
};

export const organizationSettingsNamespace = "scoped-session-organizations";
export type OrganizationSettings = {
	enabled: boolean;
	unscopedAccessGroups?: { allowGroups: string[]; denyGroups: string[] } | null;
	selectionStrategy?: "DEFAULT" | "ALWAYS_SHOW";
	[key: string]: unknown;
};
const sessionOrganization = () => organizationsOf(currentUser().id)[0] ?? org.rid;
export const organizationSettings = async (organizationRid = sessionOrganization()): Promise<OrganizationSettings> =>
	(await kvGet<OrganizationSettings>(organizationSettingsNamespace, organizationRid)) ?? { enabled: false };
export const unscopedAccessAllowed = async (organizationRid = sessionOrganization()) => {
	const { enabled, unscopedAccessGroups } = await organizationSettings(organizationRid);
	if (!enabled) return true;
	if (!unscopedAccessGroups) return false;
	const { allowGroups, denyGroups } = unscopedAccessGroups;
	const { groups } = await resolvePrincipal(currentUser().id);
	if (denyGroups.some((id) => groups.has(id))) return false;
	return !allowGroups.length || allowGroups.some((id) => groups.has(id));
};

export const definitionInfo = async (organizationRid = sessionOrganization()) => ({
	unscopedAccessAllowed: await unscopedAccessAllowed(organizationRid),
	scopedSessionDefinitions: await listDefinitions(organizationRid),
	selectionStrategy: (await organizationSettings(organizationRid)).selectionStrategy ?? "DEFAULT",
});

export const currentScopedSession = async () => {
	const selection = await readSelection();
	if (selection.type !== "definition") return selection;
	const definition = await getDefinition(selection.definition.scopedSessionDefinitionId);
	return definition
		? { type: "definition" as const, definition: { scopedSessionDefinition: definition } }
		: { type: "notFound" as const, notFound: {} };
};

const service: Service = {
	name: "scoped-session-definitions",
	prefix: "/multipass/api",
	handle: async ({ path, method, body }) => {
		const rest = path.slice(service.prefix.length);
		if (method === "GET" && rest === "/sessions/definitions/current") return json(await currentScopedSession());
		if (method === "GET" && rest === "/sessions/definitions/me") {
			const current = await currentScopedSession();
			return json(current.type === "definition" ? current.definition.scopedSessionDefinition : null);
		}
		const organization = rest.match(/^\/sessions\/definitions\/organizations\/([^/]+)$/);
		if (method === "GET" && organization) return json(await listDefinitions(decodeURIComponent(organization[1])));
		const item = rest.match(/^\/sessions\/definitions\/([^/]+)$/);
		if (!(method === "POST" && rest === "/sessions/definitions") && !(item && ["PUT", "DELETE"].includes(method))) return undefined;
		if (!currentUser().isAdmin) return conjureErrorResponse("PERMISSION_DENIED");
		const id = item ? decodeURIComponent(item[1]) : randomUUID();
		const existing = item ? await getDefinition(id) : undefined;
		if (item && !existing) return conjureErrorResponse("NOT_FOUND");
		if (method === "DELETE") {
			await pg`delete from kv where namespace = ${definitionNamespace} and key = ${id}`;
			return new Response(null, { status: 204 });
		}
		const input = await body();
		if (!input || typeof input.displayName !== "string" || !input.displayName.trim() || (input.groupIds !== undefined && (!Array.isArray(input.groupIds) || input.groupIds.some((id: unknown) => typeof id !== "string")))) return conjureErrorResponse("INVALID_ARGUMENT");
		const definition: ScopedDefinition = { ...existing, ...input, id, organizationRid: input.organizationRid ?? existing?.organizationRid ?? org.rid, groupIds: input.groupIds ?? existing?.groupIds ?? [] };
		await kvGet(definitionNamespace, "");
		await kvSet(definitionNamespace, id, definition);
		return json(definition);
	},
};

export default service;

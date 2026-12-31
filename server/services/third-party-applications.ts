import { defaultProjectRid } from "../lib/demo-data";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { type Ctx, json, type Service } from "../router";

type Entity = Record<string, unknown> & { rid: string };

const THIRD_PARTY_PREFIX = "/third-party-application-service/api";

const { map: applications, save: saveApplications } = await persistentMap<
	string,
	Entity
>("third-party-application-service", "applications");
const { map: clients, save: saveClients } = await persistentMap<string, Entity>(
	"third-party-application-service",
	"clients",
);
export { applications, clients, saveClients };

const saveKind = (kind: string) => {
	if (kind === "applications") saveApplications();
	else saveClients();
};

const kinds: Record<string, { store: Map<string, Entity>; rid: string }> = {
	applications: {
		store: applications,
		rid: "ri.third-party-applications.main.application",
	},
	clients: { store: clients, rid: "ri.multipass.main.oauth2-client" },
};

const visible = (entity: Entity) =>
	currentUser().isAdmin || entity.ownerId === currentUser().id;

const redact = ({ clientSecret, ...entity }: Entity) => ({
	...entity,
	hasClientSecret: typeof clientSecret === "string" && clientSecret !== "",
});

const present = (kind: string, entity: Entity) =>
	kind === "clients" ? redact(entity) : entity;

const presentOwned = (kind: string, entity: Entity) =>
	entity.ownerId === currentUser().id ? entity : present(kind, entity);

const page = (kind: string, items: Entity[]) => {
	const shown = items.map((entity) => present(kind, entity));
	return { values: shown, data: shown, nextPageToken: null };
};

const randomSecret = () =>
	`${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");

const create = (kind: string, input: Record<string, unknown>) => {
	const { store, rid } = kinds[kind];
	const now = new Date().toISOString();
	const id = crypto.randomUUID();
	const entity: Entity = {
		...input,
		rid: `${rid}.${id}`,
		...(kind === "clients" && {
			clientId: id,
			clientSecret: randomSecret(),
			redirectUris: input.redirectUris ?? [],
			grantTypes: input.grantTypes ?? ["AUTHORIZATION_CODE"],
		}),
		createdAt: now,
		updatedAt: now,
		createdBy: "admin",
		ownerId: currentUser().id,
	};
	store.set(entity.rid, entity);
	saveKind(kind);
	return entity;
};

export const findInboundClient = (clientId: string) =>
	[...clients.values()].find((client) => client.clientId === clientId) as
		| (Entity & {
				clientId: string;
				clientSecret: string;
				redirectUris?: unknown;
				grantTypes?: unknown;
				ownerId?: string;
		  })
		| undefined;

const notFound = () => json({ errorName: "NotFound" }, { status: 404 });

const forbidden = () =>
	json(
		{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
		{ status: 403 },
	);

const hiddenParent = (entity: Entity) => {
	const parent =
		typeof entity.applicationRid === "string"
			? applications.get(entity.applicationRid)
			: undefined;
	return parent !== undefined && !visible(parent);
};

const protectedFields = [
	"rid",
	"clientId",
	"clientSecret",
	"ownerId",
	"createdBy",
	"createdAt",
	"applicationRid",
];

const handle = async ({ path, method, body, url }: Ctx, prefix: string) => {
	const parts = path
		.slice(prefix.length)
		.split("/")
		.filter(Boolean)
		.map(decodeURIComponent);

	const kind = [...parts].reverse().find((p) => p in kinds);
	if (!kind) return undefined;
	const { store } = kinds[kind];
	const tail = parts.slice(parts.lastIndexOf(kind) + 1);
	const parentRid =
		kind === "clients"
			? parts[parts.lastIndexOf(kind) - 1] ||
				url.searchParams.get("applicationRid") ||
				undefined
			: undefined;
	const scoped = () =>
		[...store.values()].filter(
			(c) => visible(c) && (!parentRid || c.applicationRid === parentRid),
		);

	const [id, action] = tail;

	if (!id || id === "list" || id === "search") {
		if (method === "GET" || id) return json(page(kind, scoped()));
		const input = (await body()) ?? {};
		const requestedParentRid = parentRid ?? input.applicationRid;
		if (kind === "clients" && typeof requestedParentRid === "string") {
			const parent = applications.get(requestedParentRid);
			if (parent && !visible(parent)) return notFound();
		}
		const entity = create(
			kind,
			parentRid ? { ...input, applicationRid: parentRid } : input,
		);
		if (kind === "applications") {
			const { ensureMcpCompassResources, mcpThirdPartyApps } = await import(
				"./mcp-hub"
			);
			const version =
				typeof entity.version === "object" && entity.version !== null
					? (entity.version as Record<string, unknown>)
					: {};
			const appName = String(
				entity.name ?? version.displayName ?? "New Application",
			);
			const appDesc = String(entity.description ?? version.description ?? "");
			const parentProjectRid = String(
				entity.parentProjectRid ??
					entity.parentFolderRid ??
					entity.projectRid ??
					defaultProjectRid(),
			);
			const clientType =
				entity.clientType === "CONFIDENTIAL" ? "CONFIDENTIAL" : "PUBLIC";
			mcpThirdPartyApps.set(entity.rid, {
				rid: entity.rid,
				name: appName,
				description: appDesc,
				parentProjectRid,
				clientId: String(
					entity.clientId ?? crypto.randomUUID().replaceAll("-", ""),
				),
				clientType,
				clientCredentialsGrantEnabled:
					entity.clientCredentialsGrantEnabled === true ||
					clientType === "CONFIDENTIAL",
				authorizationCodeGrantEnabled:
					entity.authorizationCodeGrantEnabled !== false,
				mcpDescription:
					typeof entity.mcpDescription === "string"
						? entity.mcpDescription
						: null,
				operationsV2: Array.isArray(entity.operationsV2)
					? entity.operationsV2.map(String)
					: [
							"ONTOLOGY_MCP_READ",
							"ONTOLOGIES_READ",
							"ONTOLOGIES_WRITE",
							"READ_DATA",
							"WRITE_DATA",
							"MEDIASETS_READ",
							"SQL_QUERIES_EXECUTE",
						],
				createdAt: String(entity.createdAt ?? new Date().toISOString()),
			});
			ensureMcpCompassResources();
		}
		return json(entity);
	}

	const found = store.get(id);
	if (found && !visible(found))
		return kind === "clients" && !hiddenParent(found)
			? forbidden()
			: notFound();
	const entity = found;

	if (action === "secret" || action === "rotate-secret") {
		if (!entity) return notFound();
		entity.clientSecret = randomSecret();
		entity.updatedAt = new Date().toISOString();
		saveKind(kind);
		return json(entity);
	}

	if (method === "GET") {
		if (!entity) return notFound();
		return json(presentOwned(kind, entity));
	}
	if (method === "DELETE") {
		if (!entity) return notFound();
		store.delete(id);
		saveKind(kind);
		return json({});
	}
	if (method === "PUT" || method === "POST" || method === "PATCH") {
		if (!entity) return notFound();
		const input = (await body()) ?? {};
		const allowed = Object.fromEntries(
			Object.entries(input).filter(([key]) => !protectedFields.includes(key)),
		);
		Object.assign(entity, allowed, {
			updatedAt: new Date().toISOString(),
		});
		saveKind(kind);
		return json(presentOwned(kind, entity));
	}
	return undefined;
};

export default {
	name: "third-party-applications",
	prefix: THIRD_PARTY_PREFIX,
	handle: (ctx) => handle(ctx, THIRD_PARTY_PREFIX),
} satisfies Service;

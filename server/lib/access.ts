import type { Plan } from "../query/plan";
import postWrites from "./post-writes.json";
import {
	enforcing,
	operationsForResource,
	type PrincipalInfo,
	refreshCustomRoles,
	resolvePrincipal,
} from "./authz";
import { setAuditOrganizationResolver } from "./audit";
import { type CurrentUser, currentUser } from "./current-user";
import { unionInputsOf } from "./dataset-view-store";
import { markingsHeldBy, markingsOf, missingMarkings } from "./markings-enforce";
import { persistentMap } from "./persistent-state";
import { accessFor } from "./rlp-eval";
import {
	branches,
	byRid,
	org,
	objectTypeDefs,
	type Resource,
	resources,
	transactions,
} from "./store";

export const READ = "compass:read-resource";
export const WRITE = "compass:write-resource";

export type Organization = {
	rid: string;
	name: string;
	members: string[];
	createdAt: string;
};

const { map: organizations, save } = await persistentMap<string, Organization>(
	"fossantir-organizations",
	"state",
);

export const listOrganizations = () => [
	{ rid: org.rid, name: org.name, members: [], createdAt: "", default: true },
	...[...organizations.values()].map((o) => ({ ...o, default: false })),
];

export const createOrganization = (name: string, rid = `ri.multipass..organization.${crypto.randomUUID()}`) => {
	const created = { rid, name, members: [], createdAt: new Date().toISOString() };
	organizations.set(rid, created);
	save();
	return created;
};

export const updateOrganization = (rid: string, name: string) => {
	const found = organizations.get(rid);
	if (!found) return undefined;
	found.name = name;
	save();
	return found;
};

export const setOrganizationMembers = (rid: string, members: string[]) => {
	const found = organizations.get(rid);
	if (!found) return undefined;
	found.members = [...new Set(members)];
	save();
	return found;
};

export const deleteOrganization = (rid: string) => {
	const removed = organizations.delete(rid);
	save();
	return removed;
};

type Claim = { organization?: string; createdBy: string; kind: string; parent?: string };

const { map: claims, save: saveClaims } = await persistentMap<string, Claim>(
	"fossantir-organizations",
	"claims",
);

export const claim = (
	rid: string,
	kind = "record",
	user: Pick<CurrentUser, "id"> = currentUser(),
	parent?: string,
) => {
	if (claims.has(rid) || byRid(rid)) return claims.get(rid);
	const organization = (parent ? organizationOf(parent) : undefined) ?? organizationsOf(user.id)[0];
	const entry = { organization, createdBy: user.id, kind, parent };
	claims.set(rid, entry);
	saveClaims();
	return entry;
};

export const unclaim = (rid: string) => {
	if (claims.delete(rid)) saveClaims();
};

export const claimOf = (rid: string) => claims.get(rid);

export const organizationsOf = (userId: string) =>
	[...organizations.values()].filter((o) => o.members.includes(userId)).map((o) => o.rid);

export const administersOrganization = (organizationRid: string, user: CurrentUser = currentUser()) => {
	if (user.isAdmin) return true;
	if (!user.roles?.includes("organization-administrator")) return false;
	const mine = organizationsOf(user.id);
	return mine.length ? mine.includes(organizationRid) : organizationRid === org.rid;
};

export const administersUser = (userId: string) => {
	const user = currentUser();
	const theirs = organizationsOf(userId);
	if (!theirs.length) return user.isAdmin || Boolean(user.roles?.includes("organization-administrator"));
	return theirs.some((rid) => administersOrganization(rid, user));
};

setAuditOrganizationResolver((actorId, rid) => ({
	organization: actorId ? (organizationsOf(actorId)[0] ?? org.rid) : undefined,
	resourceOrganization: rid ? organizationOf(rid) : undefined,
}));

const chainOf = (rid: string) => {
	const chain: Resource[] = [];
	const seen = new Set<string>();
	for (let at = byRid(rid); at && !seen.has(at.rid); at = at.parent ? byRid(at.parent) : undefined) {
		seen.add(at.rid);
		chain.push(at);
	}
	return chain;
};

export const organizationOf = (rid: string): string | undefined => {
	const claimed = claims.get(rid);
	if (claimed) return claimed.organization ?? organizationsOf(claimed.createdBy)[0];
	const chain = chainOf(rid);
	const stamped = chain.find((r) => r.organization)?.organization;
	if (stamped) return stamped;
	for (const resource of chain) {
		const owned = organizationsOf(resource.createdBy)[0];
		if (owned) return owned;
	}
	return undefined;
};

export const inOrganization = (user: Pick<CurrentUser, "id" | "isAdmin">, rid: string) => {
	const owner = organizationOf(rid);
	if (!owner) return true;
	const mine = organizationsOf(user.id);
	if (mine.length) return mine.includes(owner);
	if (user.isAdmin) return true;
	return owner === org.rid;
};

export const actsForOrganization = (rid: string, user: Pick<CurrentUser, "id" | "isAdmin"> = currentUser()) => {
	const mine = organizationsOf(user.id);
	if (mine.length) return mine.includes(rid);
	return user.isAdmin || !organizations.has(rid);
};

const datasetForObjectType = (typeId: string) =>
	objectTypeDefs.find((d) => d.id === typeId || d.rid === typeId)?.datasetRid ??
	resources.find((r) => r.type === "dataset" && r.name === typeId)?.rid;

const SHARED_ROOTS = new Set([
	"ri.compass.main.folder.0",
	"ri.compass.main.folder.root",
	"ri.compass.main.collection-root.0",
]);

export const governedRid = (raw: string): string | undefined => {
	const rid = raw.trim();
	if (SHARED_ROOTS.has(rid)) return undefined;
	if (claims.has(rid)) return rid;
	if (byRid(rid)) return byRid(rid)?.rid;
	const branch = branches.find((b) => b.rid === rid);
	if (branch) return branch.datasetRid;
	const table = rid.match(/^ri\.tables\.main\.table\.(.+)$/);
	if (table && byRid(`ri.foundry.main.dataset.${table[1]}`)) return `ri.foundry.main.dataset.${table[1]}`;
	const txn = transactions.find((t) => t.rid === rid);
	if (txn) return txn.datasetRid;
	const typed = rid.match(/^ri\.ontology\.main\.object-type\.(.+)$/);
	if (typed) return datasetForObjectType(typed[1]);
	const object = rid.match(/^ri\.phonograph2-objects\.main\.object\.([^.]+)\./);
	if (object) return datasetForObjectType(object[1]);
	return undefined;
};

export type Decision = {
	allowed: boolean;
	resource: string;
	operation: string;
	reason: "ok" | "ungoverned" | "disabled" | "organization" | "markings" | "role";
	missing?: string[];
};

export class AccessDeniedError extends Error {
	decision: Decision;
	constructor(decision: Decision) {
		super(`${decision.reason}: ${decision.operation} denied on ${decision.resource}`);
		this.decision = decision;
	}
}

const roleAllows = (principal: PrincipalInfo, rid: string, operation: string) =>
	operationsForResource(rid, principal, [operation], enforcing()).length === 1;

export const authorize = async (
	rid: string,
	operation: string = READ,
	user: CurrentUser = currentUser(),
): Promise<Decision> => {
	const governed = governedRid(rid);
	if (!governed) return { allowed: true, resource: rid, operation, reason: "ungoverned" };
	const deny = (reason: Decision["reason"], missing?: string[]): Decision => ({
		allowed: false,
		resource: governed,
		operation,
		reason,
		missing,
	});
	const principal = await resolvePrincipal(user.id);
	if (principal.disabled) return deny("disabled");
	if (!inOrganization(user, governed)) return deny("organization");
	const missing = await missingMarkings(user, governed);
	if (missing.length) return deny("markings", missing);
	if (claims.has(governed)) return { allowed: true, resource: governed, operation, reason: "ok" };
	await refreshCustomRoles();
	if (!roleAllows(principal, governed, operation)) return deny("role");
	return { allowed: true, resource: governed, operation, reason: "ok" };
};

export const assertAccess = async (rid: string, operation: string = READ) => {
	const decision = await authorize(rid, operation);
	if (!decision.allowed) throw new AccessDeniedError(decision);
	return decision;
};

export const requireWrite = async (...rids: string[]) => {
	for (const rid of rids) await assertAccess(rid, WRITE);
};

export const requireWriteOn = async (value: unknown) => {
	const found = new Set<string>();
	collect(value, found);
	await requireWrite(...[...found].filter((rid) => governedRid(rid)));
};

export const writableSet = async (rids: string[]) => {
	const allowed = new Set<string>();
	for (const rid of new Set(rids)) if ((await authorize(rid, WRITE)).allowed) allowed.add(rid);
	return allowed;
};

export const deniedResponse = (decision: Decision, conceal = false) => {
	const hidden = decision.reason === "organization" || decision.reason === "disabled";
	return new Response(
		JSON.stringify({
			errorCode: hidden ? "NOT_FOUND" : "PERMISSION_DENIED",
			errorName: hidden ? "Compass:NotFound" : "Default:PermissionDenied",
			errorInstanceId: crypto.randomUUID(),
			parameters: hidden
				? { rid: decision.resource }
				: {
						...(conceal ? {} : { resourceRid: decision.resource }),
						operation: decision.operation,
						reason: decision.reason,
						...(decision.missing ? { missingMarkings: decision.missing } : {}),
					},
		}),
		{ status: hidden ? 404 : 403, headers: { "content-type": "application/json" } },
	);
};

const tooLargeResponse = () =>
	new Response(
		JSON.stringify({
			errorCode: "REQUEST_ENTITY_TOO_LARGE",
			errorName: "Default:RequestEntityTooLarge",
			errorInstanceId: crypto.randomUUID(),
			parameters: { reason: "the request is too large to check for access" },
		}),
		{ status: 413, headers: { "content-type": "application/json" } },
	);

export const visibilityFor = async (user: CurrentUser = currentUser()) => {
	await refreshCustomRoles();
	const principal = await resolvePrincipal(user.id);
	const held = new Set((await markingsHeldBy(user.id)).map((m) => m.id));
	const orgId = org.rid.split(".").pop();
	return (rid: string) => {
		if (principal.disabled) return false;
		const governed = governedRid(rid);
		if (!governed) return true;
		if (!inOrganization(user, rid)) return false;
		if (claims.has(rid)) return true;
		if (markingsOf(governed).some((id) => id !== orgId && !held.has(id))) return false;
		return !enforcing() || roleAllows(principal, governed, "compass:discover");
	};
};

export const readabilityFor = async (user: CurrentUser = currentUser()) => {
	const visible = await visibilityFor(user);
	const principal = await resolvePrincipal(user.id);
	return (rid: string) => {
		if (!visible(rid)) return false;
		const governed = governedRid(rid);
		if (!governed || claims.has(governed)) return true;
		const type = byRid(governed)?.type;
		if (type === "compass-folder" || type === "compass-project") return true;
		return roleAllows(principal, governed, READ);
	};
};

const escapeRegex = (text: string) => text.replace(/[.*+?^$()|[\]\\]/g, "\\$&");

const POST_WRITES = (postWrites as Array<{ path: string; operations: string[] }>).map((entry) => ({
	...entry,
	pattern: new RegExp(
		`(?:^|/)${entry.path
			.split("/")
			.filter(Boolean)
			.map((segment) => (segment.startsWith("{") ? "[^/]+" : escapeRegex(segment)))
			.join("/")}$`,
	),
}));

const POST_READS = /^\/foundry-ml\/api\/objectives\/v1\/objective\/[^/]+\/submissions\/checks\/v2$/;

export const writeOperationOf = (path: string) =>
	POST_READS.test(path) ? undefined : POST_WRITES.find((entry) => entry.pattern.test(path));

const READ_CALLS = [
	/^POST \/stream-catalog\/api\/catalog\/streams[23]?$/,
	/^POST \/(?:monocle|multipass|compass)\/api\/permissions\/(?:containers|data|markings(?:-with-changes)?|operations-with-changes(?:\/shared)?)$/,
	/^POST \/quiver\/api\/analysis\/v1\/(?:analysisHistory|session)\/[^/]+$/,
	/^POST \/spark-configuration-service\/api\/profiles\/containers$/,
	/^POST \/hubble-server\/api\/insight\/workbook-stash\/(?:save|update|recents\/by-workbook\/drop)$/,
	/^PUT \/models\/api\/model\/(?:model-version-search|[^/]+\/(?:usage|resolved-branch))$/,
	/^PUT \/compass\/api\/hierarchy\/v2\/batch\/(namespaces(\/(resources|quota))?|projects(-v3)?|resources\/(projects|enrollments))$/,
	/^PUT \/compass\/api\/hierarchy\/v2\/roles\/effective\/(grants|principals)$/,
	/^PUT \/compass\/api\/(batch\/tags\/resources|projects\/previews\/batch-get\/granted-roles)$/,
	/^PUT \/(foundry-dependency-service|provenance)\/api\/dependencies\/(batch-)?get-[a-z-]+$/,
	/^PUT \/foundry-evals\/api\/evals\/execute\/(v[23]\/)?(execution\/)?[^/]+\/(history|suggestedExecutionScope|testCases|summary|report\/[^/]+)$/,
	/^PUT \/foundry-sql-server\/api\/worksheets\/(?:get|resolve)\/bulk$/,
	/^PUT \/aip-agents\/api\/sessions\/(?:create(?:\/v2)?|history|[^/]+\/(?:create|history))$/,
	/^PUT \/object-set-service\/api\/aggregate(?:-v2)?$/,
	/^POST \/monocle\/api\/links\/source$/,
	/^POST \/magritte-coordinator\/api\/export-control\/export-control\/state\/bulk$/,
	/^POST \/workflow-builder\/api\/workflow\/release\/resources$/,
	/^POST \/(?:compass|workspace)\/api\/user-history\/(?:batch\/recently-viewed|recently-viewed\/[^/]+)$/,
	/^POST \/people\/api\/eventsink\/create-events$/,
	/^POST \/notepad\/api\/notepad\/export\/(?:word|pdf)$/,
	/^PUT \/notepad\/api\/notepad\/render\/[^/]+$/,
	/^POST \/notepad\/api\/notepad\/(?:template\/)?[^/]+\/copy$/,
	/^POST \/notepad\/api\/notepad\/convertContent$/,
	/^POST \/opus-server\/api\/graph\/v2\/(?:graph|template)\/[^/]+\/duplicate$/,
	/^PUT \/notepad\/api\/notepad\/getCompatibleDocumentSchemaVersions$/,
	/^PUT \/notepad\/api\/notepad\/template\/generate(?:Temporary)?NotepadFromTemplate(?:\/v[23])?$/,
	/^POST \/notepad\/api\/notepad\/templateGenerationJob$/,
	/^PUT \/ontology-metadata\/api\/ontology\/ontology\/(?:connectedA|a)ctionTypesFor(?:Object|Interface)Types?$/,
	/^PUT \/ontology-metadata\/api\/ontology\/ontology\/load\/(?:objectTypesFor[A-Za-z]+|entitiesForTypeGroups)$/,
	/^PUT \/ontology-metadata\/api\/ontology\/ontology\/load\/[^/]+\/[^/]+\/loadAll(?:InterfaceTypes|SharedPropertyTypes|TypeGroups)$/,
	/^PUT \/comments\/api\/[^/]+\/comments\/by-id$/,
	/^PUT \/aip-agents\/api\/agents\/(?:resource-dependencies|validate-agent-profile|resource-deployment-agents)$/,
	/^PUT \/widget-registry\/api\/scope\/saved\/bulk$/,
	/^PUT \/[^/]+\/api\/branch\/protection\/(?:batch-get|project\/batch)$/,
	/^PUT \/tables\/api\/tables\/(?:v[23]\/)?[^/]+\/(?:connection|schema|statistics\/summary)$/,
	/^PUT \/map-rendering-service\/api\/(?:render|renderV2|renderMetadata|styleMetadata|propertyParameterCompatibility|bulkCheckMrsCompatibility|loadFunctionRendererSpecs|searchObjectTypes|searchInterfaceTypes|searchRenderers|symbols\/objects\/icons)$/,
	/^PUT \/widget-registry\/api\/widget-sets\/(?:parent|releases|widgets|widgets\/id|widgets\/releases)\/bulk$/,
	/^PUT \/magritte-coordinator\/api\/artifacts-drivers\/drivers\/sources\/bulk$/,
	/^PUT \/approvals\/api\/search\/task-requests(?:\/counts)?$/,
	/^POST \/eddie\/api\/pipelines-v2\/lightweight-get-sandboxes-with-snapshots$/,
	/^POST \/eddie\/api\/pipelines-v2\/[^/]+\/sandboxes\/[^/]+\/(?:heartbeat|session\/[^/]+\/session-heartbeat)$/,
	/^PUT \/eddie\/api\/pipelines-v2\/get-sandbox-with-snapshot-for-global-branch$/,
	/^PUT \/eddie\/api\/pipelines-v2\/[^/]+\/(?:can-create-schedule(?:\/[^/]+)?|proposals\/get-proposal-for-global-branch)$/,
	/^PUT \/(?:contour|quiver|artifacts)\/api\/artifact\/(?:load_[a-z0-9_]+|localIds|externalIds|search|semantic-search|answer|recently_modified|gatekeeper-rids|(?:has|get)-gatekeeper-operations(?:-bulk)?|check-[a-z0-9-]+(?:\/[^/]+)?|generally-available-artifact\/[^/]+|find-local-gids-from-remote-gids|filter-peerable-artifact-ids|store-view)$/,
	/^POST \/(?:contour|quiver|artifacts)\/api\/artifact\/scroll$/,
	/^PUT \/branch-service\/api\/branch\/(?:dropdown-search|validate-[a-z-]+)$/,
];

export const operationFor = (method: string, path = "") => {
	if (READ_CALLS.some((pattern) => pattern.test(`${method} ${path}`))) return READ;
	if (method === "PUT" || method === "PATCH" || method === "DELETE") return WRITE;
	if (method === "POST" && writeOperationOf(path)) return WRITE;
	return READ;
};

const OBJECT_SEGMENTS = new Set(["objects", "objectTypes", "objectSets"]);
const RID = /^ri\.[a-z0-9-]+\.[a-z0-9-]*\.[a-z0-9-]+\..+/i;
const MAX_RIDS = 20_000;
const MAX_BODY = 16_000_000;
const MAX_DECODES = 4;
const BINARY_BODY = /^(multipart\/|application\/(octet-stream|zip|gzip|pdf|x-protobuf)|image\/|video\/|audio\/)/i;
const FORM_BODY = /^application\/x-www-form-urlencoded/i;

const formsOf = (value: string) => {
	const forms = [value.trim()];
	for (let round = 0; round < MAX_DECODES && forms[forms.length - 1].includes("%"); round++) {
		try {
			const decoded = decodeURIComponent(forms[forms.length - 1]).trim();
			if (decoded === forms[forms.length - 1]) break;
			forms.push(decoded);
		} catch {
			break;
		}
	}
	return forms;
};

const collect = (value: unknown, into: Set<string>, depth = 0) => {
	if (into.size >= MAX_RIDS || depth > 12) return;
	if (typeof value === "string") {
		for (const form of formsOf(value)) if (RID.test(form)) into.add(form);
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) collect(item, into, depth + 1);
		return;
	}
	if (value && typeof value === "object")
		for (const [key, item] of Object.entries(value)) {
			collect(key, into, depth + 1);
			collect(item, into, depth + 1);
		}
};

const boundedText = async (req: Request) => {
	const reader = req.body?.getReader();
	if (!reader) return undefined;
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > MAX_BODY) {
			await reader.cancel();
			return undefined;
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks).toString("utf8");
};

const pathRidsOf = (url: URL, path: string) => {
	const pathRids = new Set<string>();
	const segments = path.split("/");
	for (const [index, segment] of segments.entries()) {
		collect(segment, pathRids);
		if (index > 0 && OBJECT_SEGMENTS.has(segments[index - 1]) && segment && !segment.startsWith("ri."))
			pathRids.add(`ri.ontology.main.object-type.${segment}`);
	}
	for (const value of url.searchParams.values()) collect(value, pathRids);
	return pathRids;
};

const ridsInText = (text: string, type: string) => {
	const found = new Set<string>();
	const parsed = (() => {
		try {
			return JSON.parse(text) as unknown;
		} catch {
			return undefined;
		}
	})();
	if (parsed !== undefined) collect(parsed, found);
	else if (FORM_BODY.test(type))
		for (const value of new URLSearchParams(text).values()) collect(value, found);
	return found;
};

export const ridsOfRequest = async (req: Request, url: URL, path: string) => {
	const pathRids = pathRidsOf(url, path);
	const type = req.headers.get("content-type") ?? "";
	const length = Number(req.headers.get("content-length") ?? 0);
	const readable = Boolean(req.body) && !req.bodyUsed;
	const unread = readable && BINARY_BODY.test(type);
	const text = readable && !unread && length <= MAX_BODY
		? await boundedText(req.clone()).catch(() => undefined)
		: undefined;
	const bodyRids = text === undefined ? new Set<string>() : ridsInText(text, type);
	for (const rid of pathRids) bodyRids.delete(rid);
	const unchecked = (readable && !unread && text === undefined) || pathRids.size >= MAX_RIDS || bodyRids.size >= MAX_RIDS;
	return { pathRids: [...pathRids], bodyRids: [...bodyRids], unread, unchecked };
};

const refusalFor = async (req: Request, path: string, rids: string[]) => {
	const operation = operationFor(req.method.toUpperCase(), path);
	const seen = new Set<string>();
	const requestTarget = req.method === "POST" ? path.match(/^\/compass\/api\/request-access\/request\/(?:(?:blind|v2|v3)\/)?([^/]+)$/)?.[1] : undefined;
	const shareRequestTarget = path.match(/^\/compass\/api\/shares\/resource\/request\/([^/]+)(\/requester)?$/);
	const ownShareRequest = shareRequestTarget && (req.method === "POST" && !shareRequestTarget[2] || req.method === "GET" && shareRequestTarget[2]);
	const batchShareRequest = req.method === "POST" && /^\/compass\/api\/shares\/resource\/batch\/request(?:\/requester)?$/.test(path);
	const markingLookup = req.method === "POST" && path === "/multipass/api/authz/marking-expression/resources";
	for (const rid of rids) {
		if (rid === requestTarget || ownShareRequest && rid === shareRequestTarget[1] || batchShareRequest || markingLookup) continue;
		const governed = governedRid(rid);
		if (!governed || seen.has(governed)) continue;
		seen.add(governed);
		const decision = await authorize(rid, operation);
		if (!decision.allowed) return { rid, decision };
	}
};

const checkWhenRead = (req: Request, path: string, rids: string[]) => {
	const type = req.headers.get("content-type") ?? "";
	const readText = req.text.bind(req);
	const text = async () => {
		const value = await readText();
		const inBody = ridsInText(value, type);
		if (inBody.size >= MAX_RIDS) throw new AccessDeniedError({ allowed: false, resource: path, operation: operationFor(req.method.toUpperCase(), path), reason: "role" });
		const known = new Set(rids);
		const found = [...inBody].filter((rid) => !known.has(rid));
		const refusal = await refusalFor(req, path, found);
		if (refusal) throw new AccessDeniedError(refusal.decision);
		rids.push(...found);
		return value;
	};
	Object.defineProperty(req, "text", { value: text });
	Object.defineProperty(req, "json", { value: async () => JSON.parse(await text()) });
};

export const checkRequest = async (req: Request, url: URL, path: string) => {
	const { pathRids, bodyRids, unread, unchecked } = await ridsOfRequest(req, url, path);
	const rids = [...pathRids, ...bodyRids];
	if (unchecked) return { rids, refused: tooLargeResponse() };
	const refusal = await refusalFor(req, path, rids);
	if (refusal) return { rids, refused: deniedResponse(refusal.decision, !pathRids.includes(refusal.rid)) };
	if (unread) checkWhenRead(req, path, rids);
	return { rids };
};

const scansOf = (value: unknown, into: { dataset: string; branch?: string }[] = []) => {
	if (Array.isArray(value)) for (const item of value) scansOf(item, into);
	else if (value && typeof value === "object") {
		const node = value as Record<string, unknown>;
		if (node.kind === "scan" && typeof node.dataset === "string") into.push({ dataset: node.dataset, branch: typeof node.branch === "string" ? node.branch : undefined });
		for (const item of Object.values(node)) scansOf(item, into);
	}
	return into;
};

export const assertUnionInputsReadable = async (datasetRid: string, branchId = "master", seen = new Set<string>()) => {
	const key = JSON.stringify([datasetRid, branchId]);
	if (seen.has(key)) return;
	seen.add(key);
	for (const input of unionInputsOf(datasetRid, branchId) ?? []) {
		await assertAccess(input.datasetRid);
		await assertUnionInputsReadable(input.datasetRid, input.branch, seen);
	}
};

export const assertPlanReadable = async (plan: Plan, options?: { branchId?: string; branches?: Record<string, string> }) => {
	const seen = new Set<string>();
	for (const { dataset, branch } of scansOf(plan)) {
		await assertAccess(dataset, READ);
		await assertUnionInputsReadable(dataset, branch ?? options?.branches?.[dataset] ?? options?.branchId, seen);
	}
};

export const rawReadAllowed = (datasetRid: string, branchId = "master") =>
	!accessFor([datasetRid], datasetRid, branchId);

export const isAdminCaller = () => currentUser().isAdmin && !organizationsOf(currentUser().id).length;

const IDENTITY_KEY = /^(rid|[a-z][A-Za-z]*Rid)$/;

const identitiesOf = (item: Record<string, unknown>) =>
	Object.entries(item)
		.filter(([key, value]) => IDENTITY_KEY.test(key) && typeof value === "string" && RID.test(value))
		.map(([, value]) => value as string);

const identityOf = (item: Record<string, unknown>) => identitiesOf(item)[0];

const prune = (value: unknown, visible: (rid: string) => boolean, depth = 0): unknown => {
	if (depth > 8) return value;
	if (Array.isArray(value))
		return value
			.filter((item) => {
				if (typeof item === "string") return !RID.test(item) || visible(item);
				if (!item || typeof item !== "object") return true;
				const record = item as Record<string, unknown>;
				if (typeof record.rid === "string" && RID.test(record.rid)) return visible(record.rid);
				return identitiesOf(record).every(visible);
			})
			.map((item) => prune(item, visible, depth + 1));
	if (!value || typeof value !== "object") return value;
	const record = value as Record<string, unknown>;
	const owned = typeof record.rid === "string" && RID.test(record.rid);
	return Object.fromEntries(
		Object.entries(record)
			.filter(([key]) => !RID.test(key) || visible(key))
			.filter(([key, item]) => !owned || key === "rid" || !IDENTITY_KEY.test(key) || typeof item !== "string" || !RID.test(item) || visible(item))
			.map(([key, item]) => [key, prune(item, visible, depth + 1)]),
	);
};

const MAX_FILTERED = 5_000_000;

const unrestricted = (user: CurrentUser) => user.isAdmin && !organizationsOf(user.id).length && !enforcing();

export const filterResponse = async (response: Response) => {
	const user = currentUser();
	if (unrestricted(user)) return response;
	if (!(response.headers.get("content-type") ?? "").includes("json")) return response;
	if (!response.ok || response.body === null) return response;
	const length = Number(response.headers.get("content-length") ?? 0);
	if (length > MAX_FILTERED) return response;
	const text = await response.clone().text();
	if (text.length > MAX_FILTERED || !text.includes("ri.")) return response;
	const parsed = (() => {
		try {
			return JSON.parse(text) as unknown;
		} catch {
			return undefined;
		}
	})();
	if (parsed === undefined) return response;
	const visible = await visibilityFor(user);
	const pruned = JSON.stringify(prune(parsed, visible));
	if (pruned === text) return response;
	const headers = new Headers(response.headers);
	headers.delete("content-length");
	return new Response(pruned, { status: response.status, statusText: response.statusText, headers });
};

export const claimCreated = async (request: { rids: string[] }, response: Response) => {
	const user = currentUser();
	if (!organizationsOf(user.id).length || !response.ok) return;
	if (!(response.headers.get("content-type") ?? "").includes("json")) return;
	const parsed = await response
		.clone()
		.json()
		.catch(() => undefined);
	const found = new Set<string>();
	const top = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
	const rid = top ? identityOf(top) : undefined;
	if (rid) found.add(rid);
	for (const candidate of found)
		if (!request.rids.includes(candidate) && !governedRid(candidate)) claim(candidate, "created", user);
};

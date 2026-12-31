import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { org } from "../lib/store";
import {
	append,
	clear,
	configs,
	documentIds,
	history,
	latest,
	refreshAppConfigs,
	scopeKeyOf,
	scopesForDocument,
	type Revision,
} from "../lib/app-config-store";
import { json, type Service } from "../router";

type Body = Record<string, unknown>;
const isRecord = (value: unknown): value is Body =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const validScope = (scope: unknown) => {
	if (!isRecord(scope)) return false;
	const type = scope.type;
	if (type !== "enrollment" && type !== "organization" && type !== "namespace")
		return false;
	const id = scope[type];
	return typeof id === "string" && id.length > 0 && !id.includes("|");
};
const defaultScope = (name: string) => {
	if (configs[name].scope === "ENROLLMENT")
		return { type: "enrollment", enrollment: enrollmentRid };
	if (configs[name].scope === "NAMESPACE")
		return { type: "namespace", namespace: "default" };
	return { type: "organization", organization: org.rid };
};
const scopeOf = (name: string, value: unknown) => value ?? defaultScope(name);
const metadata = (revision: Revision) => ({
	version: revision.version,
	author: revision.author,
	timestamp: revision.timestamp,
	...(revision.message === null ? {} : { message: revision.message }),
});
const locator = (id: string, scope: unknown, revision?: Revision) => ({
	documentId: id,
	scopeId: scope,
	...(revision ? { version: revision.version } : {}),
});
const permissions = () =>
	currentUser().isAdmin
		? ["READ", "WRITE", "CREATE", "MANAGE_SECURITY"]
		: ["READ"];
const error = (status: number, name: string) =>
	json(
		{
			errorCode:
				status === 404
					? "NOT_FOUND"
					: status === 403
						? "PERMISSION_DENIED"
						: "CONFLICT",
			errorName: name,
		},
		{ status },
	);
const invalid = () =>
	json(
		{ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" },
		400,
	);
const selected = (
	name: string,
	scope: unknown,
	id: string,
	version?: unknown,
) => {
	const revisions = history(name, scopeKeyOf(scope) ?? "", id);
	const revision =
		version == null
			? revisions.at(0)
			: revisions.find((entry) => String(entry.version) === String(version));
	if (version != null && !revision)
		return error(404, "ApplicationConfig:DocumentNotFound");
	return json({
		documentId: id,
		...(revision ? { content: revision.content } : {}),
		metadata: {
			locator: locator(id, scope, revision),
			permissions: permissions(),
		},
	});
};
const page = <T>(items: T[], size: unknown, token: unknown) => {
	const offset = Math.max(0, Number(token) || 0);
	const limit = Math.min(500, Math.max(1, Number(size) || 20));
	return {
		items: items.slice(offset, offset + limit),
		...(offset + limit < items.length
			? { pagingToken: String(offset + limit) }
			: {}),
	};
};
const targetOf = (body: Body) => {
	const intent = isRecord(body.intent) ? body.intent : {};
	const create = intent.createDocument;
	if (typeof create === "string") return create;
	if (isRecord(create) && typeof create.documentId === "string")
		return create.documentId;
	if (typeof intent.updateDocument === "string") return intent.updateDocument;
	return typeof body.documentId === "string" ? body.documentId : undefined;
};
const write = async (name: string, body: Body) => {
	if (!currentUser().isAdmin) return error(403, "Default:PermissionDenied");
	const scope = scopeOf(name, body.scope);
	const id = targetOf(body);
	const payload = body.writePayload;
	if (!id || !isRecord(payload) || !isRecord(payload.content)) return invalid();
	const key = scopeKeyOf(scope) ?? "";
	const info = (payload.metadata ?? {}) as Body;
	const revision = await append(
		name,
		key,
		id,
		{
			author: currentUser().id,
			timestamp: new Date().toISOString(),
			message: typeof info.message === "string" ? info.message : null,
			content: payload.content,
		},
		info.ifLatestVersion,
	);
	if (!revision) return error(409, "ApplicationConfig:VersionMismatch");
	return json({ history: metadata(revision) });
};
const definition = async (name: string) => {
	const saved = await kvGet<{ scope: string; schema: Body }>(
		"app-config-schema",
		name,
	);
	if (saved) return saved;
	const created = {
		scope: configs[name].scope,
		schema: { type: "object", additionalProperties: true },
	};
	await kvSet("app-config-schema", name, created);
	return created;
};
const validate = async (name: string, body: Body) => {
	const registered = await definition(name);
	const content =
		body.content ??
		(isRecord(body.writePayload) ? body.writePayload.content : undefined);
	const issues: { path: string; message: string }[] = [];
	if (registered.schema.type === "object" && !isRecord(content))
		issues.push({
			path: "$",
			message: "Configuration content must be an object",
		});
	if (body.scope != null && !validScope(body.scope))
		issues.push({ path: "scope", message: "Invalid scope" });
	return json({ valid: issues.length === 0, errors: issues });
};
const route =
	(name: string, prefix: string): Service["handle"] =>
	async ({ path, method, url, body }) => {
		const action = path.slice(prefix.length + 1);
		const scope = defaultScope(name);
		if (method === "GET") {
			if (action === "type/schema/scope")
				return json((await definition(name)).scope);
			if (action === "type/schema")
				return json((await definition(name)).schema);
			const doc = /^document\/([^/]+)(?:\/(history|[^/]+))?$/.exec(action);
			if (!doc) return undefined;
			const id = (() => {
				try {
					return decodeURIComponent(doc[1]);
				} catch {
					return undefined;
				}
			})();
			if (!id) return invalid();
			await refreshAppConfigs();
			const scopes =
				configs[name].scope === "NAMESPACE" ? scopesForDocument(name, id) : [];
			if (scopes.length > 1) return error(409, "Default:Conflict");
			const namespace = scopes[0]?.slice("namespace:".length);
			const selectedScope = namespace ? { type: "namespace", namespace } : scope;
			if (doc[2] === "history") {
				const records = history(
					name,
					scopeKeyOf(selectedScope) ?? "",
					id,
				).filter(
					(revision) =>
						!url.searchParams.has("startingAfterVersion") ||
						revision.version <
							Number(url.searchParams.get("startingAfterVersion")),
				);
				const result = page(records, url.searchParams.get("pageSize"), 0);
				return json({
					history: result.items.map((revision) => ({
						history: metadata(revision),
					})),
					...(result.pagingToken
						? { pagingToken: String(result.items.at(-1)?.version) }
						: {}),
				});
			}
			return selected(name, selectedScope, id, doc[2]);
		}
		if (method !== "PUT") return undefined;
		const input = await body();
		const request = isRecord(input) ? input : {};
		if (action === "validate" || action === "validate-content")
			return validate(name, request);
		const requestedScope = scopeOf(name, request.scope);
		if (!validScope(requestedScope)) return invalid();
		const key = scopeKeyOf(requestedScope) ?? "";
		if (action === "write") return write(name, request);
		if (action === "reset") {
			if (!currentUser().isAdmin) return error(403, "Default:PermissionDenied");
			if (
				request.documentId != null &&
				(typeof request.documentId !== "string" || !request.documentId)
			)
				return invalid();
			await clear(
				name,
				key,
				typeof request.documentId === "string" ? request.documentId : undefined,
			);
			return json({
				documents: documentIds(name, key).filter(
					(id) => !!latest(name, key, id),
				),
			});
		}
		if (action === "import-marketplace-payload") {
			const payload =
				request.payload ?? request.writePayload ?? request.marketplacePayload;
			if (!isRecord(payload)) return invalid();
			return write(name, {
				...request,
				writePayload: {
					content: payload.content ?? payload,
					metadata: payload.metadata ?? {},
				},
				documentId: targetOf(request) ?? configs[name].documents[0],
			});
		}
		if (
			action === "document/load" ||
			action === "document/history" ||
			action === "document" ||
			action === "document/full"
		) await refreshAppConfigs();
		if (action === "document/load") {
			const id = request.documentId;
			if (typeof id !== "string")
				return error(404, "ApplicationConfig:DocumentNotFound");
			return selected(name, requestedScope, id, request.version);
		}
		if (action === "document/history") {
			const id = request.documentId;
			if (typeof id !== "string")
				return error(404, "ApplicationConfig:DocumentNotFound");
			const after =
				request.startingAfterVersion ?? url.searchParams.get("pagingToken");
			const revisions = history(name, key, id).filter(
				(revision) => after == null || revision.version < Number(after),
			);
			const result = page(revisions, request.pageSize, 0);
			return json({
				history: result.items.map((revision) => ({
					history: metadata(revision),
				})),
				...(result.pagingToken
					? { pagingToken: String(result.items.at(-1)?.version) }
					: {}),
			});
		}
		if (action === "document" || action === "document/full") {
			const ids = documentIds(name, key).filter(
				(id) => !!latest(name, key, id),
			);
			const result = page(
				ids,
				url.searchParams.get("pageSize") ?? request.pageSize,
				url.searchParams.get("pagingToken") ?? request.pagingToken,
			);
			const documents = result.items.map((id) => ({
				locator: locator(id, requestedScope, latest(name, key, id)),
				permissions: permissions(),
			}));
			if (action === "document/full")
				return json({
					documents: result.items.map((id, index) => ({
						...documents[index],
						content: latest(name, key, id)?.content,
					})),
					...(result.pagingToken ? { pagingToken: result.pagingToken } : {}),
				});
			return json({
				documents,
				...(result.pagingToken ? { pagingToken: result.pagingToken } : {}),
			});
		}
		return undefined;
	};

export const mount = (name: string): Service => {
	const prefix = `/ai-fde/api/application/configs/custom/${name}`;
	return { name, prefix, handle: route(name, prefix) };
};

export const pace = mount("appconfig-mt-pace-config");
export const pgl = mount("appconfig-mt-pgl-config");
export const externalSystemConnectorControlPanel = mount(
	"appconfig-externalsystemconnector-controlpanel-config",
);

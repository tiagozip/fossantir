import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { conflict, permissionDenied as forbidden, invalidArgument } from "../lib/conjure";
import { org } from "../lib/store";
import {
	append,
	configs,
	documentIds,
	history,
	latest,
	reset,
	type Revision,
	readDocuments,
	scopeKeyOf,
	scopesForDocument,
} from "../lib/app-config-store";
import { json, type Service } from "../router";

const readOnly = ["READ"];
const full = ["READ", "WRITE", "CREATE", "MANAGE_SECURITY"];

const permissions = () => (currentUser().isAdmin ? full : readOnly);

const failure = (errorName: string, status: number) =>
	json(
		{ errorCode: status === 404 ? "NOT_FOUND" : "CONFLICT", errorName },
		{ status },
	);

type Body = Record<string, unknown>;

const locator = (documentId: string, scope: unknown, revision?: Revision) => ({
	documentId,
	scopeId: scope,
	...(revision ? { version: revision.version } : {}),
});

const entry = (revision: Revision) => ({
	history: {
		version: revision.version,
		author: revision.author,
		timestamp: revision.timestamp,
		...(revision.message === null ? {} : { message: revision.message }),
	},
});

const intentDocument = (intent: Body | undefined) => {
	if (!intent) return undefined;
	const update = intent.updateDocument;
	if (typeof update === "string") return { id: update, create: false };
	const create = intent.createDocument;
	if (typeof create === "string") return { id: create, create: true };
	const nested = (create as Body | undefined)?.documentId;
	return typeof nested === "string" ? { id: nested, create: true } : undefined;
};

type Snapshot = Awaited<ReturnType<typeof readDocuments>>;

const SECRET_FIELDS = new Set([
	"password",
	"clientSecret",
	"bearerToken",
	"secretAccessKey",
	"accessKeyId",
	"sessionToken",
	"privateKey",
	"token",
	"apiKey",
]);

const redactSecrets = (value: unknown, depth = 0): unknown => {
	if (depth > 12) return value;
	if (Array.isArray(value)) return value.map((item) => redactSecrets(item, depth + 1));
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.entries(value as Body).map(([key, item]) => [
			key,
			SECRET_FIELDS.has(key) && typeof item === "string" && item !== "" ? "" : redactSecrets(item, depth + 1),
		]),
	);
};

const CREDENTIAL_CONFIGS = new Set(["appconfig-tiles2-mt-config"]);

const contentFor = (config: string, content: unknown) =>
	CREDENTIAL_CONFIGS.has(config) && !currentUser().isAdmin ? redactSecrets(content) : content;

export const load = (config: string, body: Body, snapshot?: Snapshot) => {
	const scopeKey = scopeKeyOf(body.scope);
	const documentId = body.documentId;
	if (!scopeKey || typeof documentId !== "string") return undefined;
	return loadDocument(config, body, scopeKey, documentId, snapshot);
};

const loadDocument = async (config: string, body: Body, scopeKey: string, documentId: string, snapshot?: Snapshot) => {
	const revisions = history(config, scopeKey, documentId, snapshot ?? await readDocuments());
	const version = body.version;
	const revision =
		version === undefined || version === null
			? revisions[0]
			: revisions.find((item) => String(item.version) === String(version));
	if (version !== undefined && version !== null && !revision)
		return failure("ApplicationConfig:DocumentNotFound", 404);
	return json({
		documentId,
		...(revision ? { content: contentFor(config, revision.content) } : {}),
		metadata: {
			locator: locator(documentId, body.scope, revision),
			permissions: permissions(),
		},
	});
};

export const list = (config: string, body: Body, url?: URL, includeContent = false) => {
	const scopeKey = scopeKeyOf(body.scope);
	if (!scopeKey)
		return includeContent && config !== configName && config !== searchTemplateConfig && config !== namespacedGaiaConfig && config !== taggingConfig ? invalid("scope is required") : undefined;
	return listDocuments(config, body, scopeKey, url, includeContent);
};

const listDocuments = async (config: string, body: Body, scopeKey: string, url: URL | undefined, includeContent: boolean) => {
	const artifactConfig = config === configName;
	const documents = await readDocuments();
	const ids = documentIds(documents, config, scopeKey);
	const pageSize = url?.searchParams.get("pageSize") ?? body.pageSize;
	const pagingToken = url?.searchParams.get("pagingToken") ?? body.pagingToken;
	const offset = Math.max(0, (artifactConfig ? Number.parseInt(String(pagingToken ?? "0"), 10) : Number(pagingToken)) || 0);
	const maxSize = includeContent ? Number.POSITIVE_INFINITY : config === taggingConfig ? 500 : 1000;
	const size = !url && pageSize == null && pagingToken == null ? ids.length : artifactConfig
		? Math.max(1, Math.min(100, Number.parseInt(String(pageSize ?? "100"), 10) || 100))
		: Math.min(maxSize, Math.max(1, Number(pageSize) || 20));
	return json({
		documents: ids.slice(offset, offset + size).map((documentId) => {
			const revision = latest(documents, config, scopeKey, documentId);
			const metadata = { locator: locator(documentId, body.scope, revision), permissions: permissions() };
			return includeContent ? { documentId, content: contentFor(config, revision?.content), metadata } : metadata;
		}),
		...(offset + size < ids.length ? { pagingToken: String(offset + size) } : {}),
	});
};

export const write = (config: string, body: Body) => {
	const scopeKey = scopeKeyOf(body.scope);
	const target = intentDocument(body.intent as Body | undefined);
	const payload = body.writePayload as Body | undefined;
	if (!scopeKey || !target || !payload) return undefined;
	if (!currentUser().isAdmin)
		return json(
			{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
			{ status: 403 },
		);
	const metadata = (payload.metadata ?? {}) as Body;
	return append(config, scopeKey, target.id, {
		author: currentUser().id,
		timestamp: new Date().toISOString(),
		message: typeof metadata.message === "string" ? metadata.message : null,
		content: payload.content,
	}, metadata.ifLatestVersion).then((revision) =>
		revision ? json(entry(revision)) : failure("ApplicationConfig:VersionMismatch", 409),
	);
};

export const page = (config: string, body: Body, token: unknown) => {
	const scopeKey = scopeKeyOf(body.scope);
	const documentId = body.documentId;
	if (!scopeKey || typeof documentId !== "string") return undefined;
	return pageHistory(config, body, scopeKey, documentId, token);
};

const pageHistory = async (config: string, body: Body, scopeKey: string, documentId: string, token: unknown) => {
	return historyPage(history(await readDocuments(), config, scopeKey, documentId), body.pageSize, body.startingAfterVersion ?? token);
};

const historyPage = (entries: Revision[], pageSize: unknown, after: unknown) => {
	const size = typeof pageSize === "number" && pageSize > 0 ? pageSize : 20;
	const revisions = entries.filter(
		(item) => after === undefined || after === null || item.version < Number(after),
	);
	const slice = revisions.slice(0, size);
	return json({
		history: slice.map(entry),
		...(revisions.length > size
			? { pagingToken: String(slice[slice.length - 1].version) }
			: {}),
	});
};

const configName = "appconfig-artifacts-fe-config";
const searchTemplateConfig = "appconfig-gaia-mt-searchtemplateconfig";
const namespacedGaiaConfig = "appconfig-gaia-mt-ns-config";
const taggingConfig = "gotham-tagging-config";
const configDocument = configs[configName].documents[0];
const effectiveSchema = async () => ({
	scope: configs[configName].scope,
	schema: { type: "object", properties: { tags: { type: "object" } } },
	...(await kvGet<{ scope: typeof configs[string]["scope"]; schema: { type: string; properties: Record<string, { type: string }> } }>("app-config", `${configName}:schema`)),
});

const record = (value: unknown): value is Body =>
	!!value && typeof value === "object" && !Array.isArray(value);

const validate = async (content: unknown) => {
	const { schema } = await effectiveSchema();
	if (!record(content)) return ["content must be an object"];
	return Object.entries(schema.properties).flatMap(([key, property]) => {
		if (!(key in content)) return [];
		const type = record(content[key]) ? "object" : Array.isArray(content[key]) ? "array" : content[key] === null ? "null" : typeof content[key];
		return type === property.type ? [] : [`${key} must be ${property.type}`];
	});
};

const definition = async (name: string) => {
	const stored = await kvGet<{ scope: string; schema: Body }>("app-config-types", name);
	const tiles = name === "appconfig-tiles2-mt-config";
	if (stored && !tiles) return stored;
	const properties = name === "appconfig-cerberus-mt-config"
		? { templateSheetIds: { type: "array", items: { type: "string" } }, featureFlags: { type: "array", items: { type: "string" } } }
		: name === "appconfig-chat-config"
			? { validServerRealmMapping: { type: "object" }, translationBlocklistRegexes: { type: "array" } }
			: name === "browser-app-config"
				? { browserConfigV1: { type: "object" }, type: { type: "string" } }
				: name === namespacedGaiaConfig
				? { dataOverlays: { type: "array" }, enterpriseMapLayers: { type: "array" } }
				: tiles
					? { sources: { type: "array" }, discoverySources: { type: "array" }, authProfiles: { type: "object" }, s3Clients: { type: "object" } }
					: {};
	const created = { scope: configs[name].scope, schema: { type: "object", properties, additionalProperties: true } };
	if (stored) {
		return { ...stored, schema: { ...stored.schema, properties: { ...properties, ...(record(stored.schema.properties) ? stored.schema.properties : {}) } } };
	}
	await kvSet("app-config-types", name, created);
	return created;
};

const legacyScope = { type: "namespace", namespace: "ri.compass.main.folder.0" };
const defaultOrganization = () => ({ type: "organization", organization: org.rid });

const organizationProperties = async (name: string) => {
	const documents = await readDocuments();
	const prefix = `${name}|${scopeKeyOf(defaultOrganization())}|`;
	const properties = new Map<string, { type: string }>();
	for (const [key, revisions] of Object.entries(documents)) {
		const content = revisions[0]?.content;
		if (!key.startsWith(prefix) || !record(content)) continue;
		for (const [field, value] of Object.entries(content)) {
			properties.set(field, { type: Array.isArray(value) ? "array" : value === null ? "null" : typeof value });
		}
	}
	return Object.fromEntries(properties);
};

const invalid = (message: string) =>
	json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message } }, 400);

const validateContent = (schema: Body, content: unknown) => {
	const errors: string[] = [];
	if (!record(content)) errors.push("content must be an object");
	else {
		const fields = record(schema.properties) ? schema.properties : {};
		for (const [key, spec] of Object.entries(fields)) {
			const value = content[key];
			const type = record(spec) ? spec.type : undefined;
			if (value !== undefined && (type === "array" ? !Array.isArray(value) : type === "object" && !record(value))) errors.push(`${key} must be an ${type}`);
		}
	}
	return { valid: errors.length === 0, errors };
};

export const appConfigHandler = (prefix: string): Service["handle"] => async ({
	path,
	method,
	body,
	url,
}) => {
	const match = path
		.slice(prefix.length)
		.match(/^\/application\/configs\/custom\/([^/]+)\/(.+)$/);
	const config = match ? configs[match[1]] : undefined;
	if (!match || !config) return undefined;
	const name = match[1];
	const action = match[2];
	const artifactConfig = name === configName;
	const namespacedGaia = name === namespacedGaiaConfig;
	const tagging = name === taggingConfig;
	if (method === "GET") {
		if (action === "type/schema/scope" || action === "type/schema") {
			const { scope, schema } = artifactConfig ? await effectiveSchema() : await definition(name);
			if (action === "type/schema/scope") {
				const stored = await kvGet<Record<string, { scope: string }>>("app-config", "types");
				return json(stored?.[name]?.scope ?? scope);
			}
			if (artifactConfig || namespacedGaia) return json(schema);
			const properties = await organizationProperties(name);
			return json({ ...schema, properties: { ...properties, ...(record(schema.properties) ? schema.properties : {}) } });
		}
		const matchDoc = /^document\/([^/]+)(?:\/([^/]+))?$/.exec(action);
		if (!matchDoc) return undefined;
		const documentId = decodeURIComponent(matchDoc[1]);
		const suffix = matchDoc[2] && decodeURIComponent(matchDoc[2]);
		const pageSize = url.searchParams.get("pageSize");
		const after = url.searchParams.get("startingAfterVersion");
		if (artifactConfig || namespacedGaia) {
			const scope = { type: "namespace", namespace: url.searchParams.get("namespace") ?? "default" };
			const request = { documentId, scope, pageSize: Number(pageSize) };
			if (suffix === "history") return page(name, request, after);
			return load(name, { ...request, version: suffix });
		}
		const documents = await readDocuments();
		if (tagging || name === "appconfig-browser-config") {
			const scope = defaultOrganization();
			const revisions = history(name, `organization:${scope.organization}`, documentId, documents);
			if (prefix === "/ai-fde/api" || revisions.length) {
				if (suffix === "history") return historyPage(revisions, Number(pageSize) || 20, after);
				return load(name, { documentId, scope, version: suffix }, documents);
			}
		}
		const scopes = scopesForDocument(name, documentId, documents);
		if (!scopes.length) return failure("ApplicationConfig:DocumentNotFound", 404);
		if (scopes.length > 1) return conflict();
		const scope = scopes[0];
		const legacy = name !== searchTemplateConfig && scope === scopeKeyOf(legacyScope);
		const revisions = history(documents, name, scope, documentId);
		if (suffix === "history")
			return historyPage(revisions, pageSize === null && !legacy ? revisions.length : Number(pageSize), after);
		const revision = suffix ? revisions.find((item) => String(item.version) === suffix) : revisions[0];
		if (!revision) return failure("ApplicationConfig:DocumentNotFound", 404);
		return json({
			documentId,
			content: contentFor(name, revision.content),
			metadata: {
				locator: locator(documentId, legacy ? legacyScope : scope, revision),
				permissions: permissions(),
			},
		});
	}
	if (method !== "PUT") return undefined;
	const request = ((await body()) ?? {}) as Body;
	if (action === "document/load") return load(name, request);
	if (action === "document" || action === "document/full") {
		const paging = (!namespacedGaia && name !== searchTemplateConfig) || url.searchParams.has("pageSize") || url.searchParams.has("pagingToken");
		return list(name, request, paging ? url : undefined, action === "document/full");
	}
	if (action === "document/history")
		return page(name, request, url.searchParams.get("pagingToken"));
	if (action === "write") {
		if (!artifactConfig) return write(name, request);
		if (!currentUser().isAdmin) return forbidden();
		const errors = await validate((request.writePayload as Body | undefined)?.content);
		return errors.length ? invalidArgument(undefined, { errors }) : write(name, request);
	}
	if (action === "validate" || action === "validate-content") {
		if (namespacedGaia) {
			const content = action === "validate-content"
				? (Object.hasOwn(request, "content") ? request.content : request)
				: (request.writePayload as Body | undefined)?.content ?? request.content;
			const valid = record(content);
			return json({ valid, errors: valid ? [] : [{ message: "Config content must be an object" }] });
		}
		if (tagging) {
			const content = action === "validate-content" ? request : (request.writePayload as Body | undefined)?.content ?? request.content;
			const valid = record(content);
			return json({ valid, errors: valid ? [] : [{ path: [], message: "configuration content must be an object" }] });
		}
		if (!artifactConfig) {
			const content = action === "validate-content"
				? (Object.hasOwn(request, "content") ? request.content : request)
				: (request.writePayload as Body | undefined)?.content ?? request.content;
			return json(validateContent((await definition(name)).schema, content));
		}
		const content = action === "validate-content" ? record(request) && Object.hasOwn(request, "content") ? request.content : request : (request.writePayload as Body | undefined)?.content;
		const errors = await validate(content);
		if (action === "validate" && (!scopeKeyOf(request.scope) || !intentDocument(request.intent as Body | undefined))) errors.push("scope and document intent are required");
		return json({ valid: errors.length === 0, errors });
	}
	if (action === "reset" || action === "import-marketplace-payload") {
		if (namespacedGaia) {
			if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			const scopeKey = scopeKeyOf(request.scope);
			const documentId = request.documentId;
			if (!scopeKey || typeof documentId !== "string") return undefined;
			if (action === "reset") return json({ removedVersions: await reset(name, scopeKey, documentId) });
			return write(name, {
				intent: { updateDocument: documentId },
				scope: request.scope,
				writePayload: { content: request.content ?? request.payload, metadata: { message: "Marketplace import" } },
			});
		}
		if (tagging) {
			const documentId = String(request.documentId ?? config.documents[0]);
			const content = action === "reset" ? {} : request.content ?? request.payload;
			if (!record(content)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			return write(name, {
				scope: request.scope ?? defaultOrganization(),
				intent: { updateDocument: documentId },
				writePayload: { content, metadata: { message: action, ...(record(request.metadata) ? request.metadata : {}) } },
			});
		}
		if (artifactConfig && !currentUser().isAdmin) return forbidden();
		let documentId = request.documentId;
		if (artifactConfig && typeof documentId !== "string") documentId = configDocument;
		if (typeof documentId !== "string" || (!artifactConfig && !scopeKeyOf(request.scope))) return invalid("documentId and scope are required");
		const content = action === "reset" ? {} : request.content ?? request.payload;
		let metadata = record(request.metadata) ? request.metadata : {};
		if (artifactConfig) {
			const errors = await validate(content);
			if (errors.length) return invalidArgument(undefined, { errors });
			metadata = { message: action, ...metadata, ifLatestVersion: request.ifLatestVersion ?? metadata.ifLatestVersion };
		} else if (action === "import-marketplace-payload" && !validateContent((await definition(name)).schema, content).valid) {
			return invalid("invalid content");
		}
		return write(name, {
			intent: { updateDocument: documentId },
			scope: request.scope,
			writePayload: { content, metadata },
		});
	}
	return undefined;
};

export const handler = appConfigHandler;

const mount = (name: string, prefix: string): Service => ({
	name,
	prefix,
	handle: appConfigHandler(prefix),
});

export const gfis = mount("gfis", "/gfis/api");
export const aiFdeTaggingConfig: Service = {
	name: "ai-fde-tagging-config",
	prefix: `/ai-fde/api/application/configs/custom/${taggingConfig}`,
	handle: handler("/ai-fde/api"),
};
export const appConfigArtifacts = mount("app-config-artifacts", "/artifacts/api");
export const aiFdeArtifactConfig: Service = {
	name: "ai-fde-artifact-config",
	prefix: `/ai-fde/api/application/configs/custom/${configName}`,
	handle: appConfigHandler("/ai-fde/api"),
};
export const appConfigChat = mount("app-config-chat", "/chat/api");
export const appConfigChatBridge = mount(
	"app-config-chat-bridge",
	"/chat-bridge/api",
);
export const appConfigCerberus = mount("app-config-cerberus", "/cerberus/api");
export const appConfigCosmos = mount("app-config-cosmos", "/cosmos/api");
export const appConfigGaia = mount("app-config-gaia", "/gaia/api");
export const appConfigGaiaAiFde: Service = {
	name: "app-config-gaia-ai-fde",
	prefix: `/ai-fde/api/application/configs/custom/${namespacedGaiaConfig}`,
	handle: handler("/ai-fde/api"),
};
export const appConfigMaverick = mount("app-config-maverick", "/maverick/api");
export const appConfigPolis = mount("app-config-polis", "/polis/api");
export const appConfigTiles2 = mount("app-config-tiles2", "/tiles2/api");
export const appConfigVideo = mount("app-config-video", "/video-api/api");

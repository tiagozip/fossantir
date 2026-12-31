import { kvGet, kvSet } from "../db";
import {
	append,
	documentIds,
	flushAppConfigs,
	history,
	latest,
	refreshAppConfigs,
	scopeKeyOf,
} from "../lib/app-config-store";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Body = Record<string, any>;
const definitions: Record<string, { scope: string; field: string }> = {
	"appconfig-authrules-config": { scope: "ENROLLMENT", field: "rules" },
	"appconfig-enterprise-auth-presets-config": { scope: "ENROLLMENT", field: "presets" },
};
const defaultScope = { type: "enrollment", enrollment: "default" };
const error = (status: number, name: string) =>
	json({ errorName: `ApplicationConfig:${name}` }, status);
const object = (value: unknown): value is Body =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const targetOf = (body: Body) => {
	const intent = body.intent ?? {};
	const target = intent.updateDocument ?? intent.createDocument ?? body.documentId;
	return typeof target === "string" ? target : target?.documentId;
};
const metadata = (revision: ReturnType<typeof latest>) =>
	revision
		? { version: revision.version, author: revision.author, timestamp: revision.timestamp, ...(revision.message ? { message: revision.message } : {}) }
		: {};

export const authConfig: Service = {
	name: "auth-config",
	prefix: "/ai-fde/api/application/configs/custom",
	handle: async ({ path, method, body, url }) => {
		const match = path.slice(authConfig.prefix.length).match(/^\/([^/]+)\/(.+)$/);
		if (!match || !definitions[match[1]]) return undefined;
		const name = match[1];
		const action = match[2];
		const definition = definitions[name];
		if (method === "GET" && action.startsWith("type/schema")) {
			const stored = await kvGet<Body>("auth-config-schema", name);
			const schema = stored ?? {
				type: "object",
				properties: { [definition.field]: { type: "array", items: { type: "object" } } },
				additionalProperties: true,
			};
			if (!stored) await kvSet("auth-config-schema", name, schema);
			if (action === "type/schema") return json(schema);
			if (action === "type/schema/scope") return json(definition.scope);
		}
		await refreshAppConfigs();
		const raw = method === "PUT" ? await body() : {};
		const request: Body = object(raw) ? raw : { documentId: raw };
		const scope = request.scope ?? defaultScope;
		const scopeKey = scopeKeyOf(scope);
		if (!scopeKey) return error(400, "InvalidScope");
		const validate = (content: unknown) => {
			const errors: { path: string; message: string }[] = [];
			if (!object(content)) errors.push({ path: "$", message: "Expected an object" });
			else if (content[definition.field] !== undefined && !Array.isArray(content[definition.field]))
				errors.push({ path: `$.${definition.field}`, message: "Expected an array" });
			else if (Array.isArray(content[definition.field]))
				content[definition.field].forEach((value: unknown, index: number) => {
					if (!object(value)) errors.push({ path: `$.${definition.field}[${index}]`, message: "Expected an object" });
				});
			return { errors, warnings: [], valid: errors.length === 0 };
		};
		if (method === "PUT" && (action === "validate" || action === "validate-content")) {
			const content = action === "validate-content" ? (request.content ?? raw) : (request.writePayload?.content ?? request.content);
			return json(validate(content));
		}
		const document = (documentId: string, version?: unknown) => {
			const revisions = history(name, scopeKey, documentId);
			const revision = version == null ? revisions[0] : revisions.find((item) => String(item.version) === String(version));
			if (!revision) return undefined;
			return {
				documentId,
				content: revision.content,
				metadata: { locator: { documentId, scopeId: scope, version: revision.version }, permissions: currentUser().isAdmin ? ["READ", "WRITE", "CREATE"] : ["READ"] },
			};
		};
		const page = (id: string) => {
			const after = request.startingAfterVersion ?? url.searchParams.get("startingAfterVersion");
			const size = Math.max(1, Math.min(100, Number(request.pageSize ?? url.searchParams.get("pageSize") ?? 20)));
			const revisions = history(name, scopeKey, id).filter((item) => after == null || item.version < Number(after));
			return json({ history: revisions.slice(0, size).map((revision) => ({ history: metadata(revision) })), ...(revisions.length > size ? { pagingToken: String(revisions[size - 1].version) } : {}) });
		};
		if (method === "PUT" && (action === "write" || action === "reset")) {
			if (!currentUser().isAdmin) return error(403, "PermissionDenied");
			const id = targetOf(request);
			if (typeof id !== "string" || !id) return error(400, "InvalidDocumentId");
			const payload = request.writePayload ?? {};
			const content = action === "reset" ? {} : payload.content;
			const validation = validate(content);
			if (!validation.valid) return json(validation, 400);
			const current = latest(name, scopeKey, id);
			const expected = payload.metadata?.ifLatestVersion ?? request.ifLatestVersion;
			if (expected != null && String(expected) !== String(current?.version)) return error(409, "VersionMismatch");
			const revision = append(name, scopeKey, id, { content, author: currentUser().id, timestamp: new Date().toISOString(), message: payload.metadata?.message ?? null });
			await flushAppConfigs();
			return json({ history: metadata(revision) });
		}
		if (method === "PUT" && (action === "document" || action === "document/full")) {
			const ids = documentIds(name, scopeKey);
			const offset = Math.max(0, Number(url.searchParams.get("pagingToken") ?? 0));
			const size = Math.max(1, Math.min(100, Number(url.searchParams.get("pageSize") ?? 20)));
			const documents = ids.slice(offset, offset + size).map((id) => document(id)).filter((item) => item !== undefined);
			return json({ documents: action.endsWith("/full") ? documents : documents.map((item) => item.metadata), ...(ids.length > offset + size ? { pagingToken: String(offset + size) } : {}) });
		}
		if (method === "PUT" && action === "document/load") return document(request.documentId, request.version) ? json(document(request.documentId, request.version)) : error(404, "DocumentNotFound");
		if (method === "PUT" && action === "document/history") return page(request.documentId);
		const get = action.match(/^document\/([^/]+)(?:\/([^/]+))?$/);
		if (method === "GET" && get) {
			const id = decodeURIComponent(get[1]);
			if (get[2] === "history") return page(id);
			const result = document(id, get[2]);
			return result ? json(result) : error(404, "DocumentNotFound");
		}
		return undefined;
	},
};

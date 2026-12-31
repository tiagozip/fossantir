import { kvGet } from "../db";
import { append, configs, documentIds, flushAppConfigs, history, latest, refreshAppConfigs, scopeKeyOf } from "../lib/app-config-store";
import { currentUser } from "../lib/current-user";
import { org } from "../lib/store";
import { json, type Service } from "../router";
import { gfis } from "./gfis";

const name = "gotham-appbar-config";
const prefix = `/ai-fde/api/application/configs/custom/${name}`;
const fallbackScope = { type: "organization", organization: org.rid };
const invalid = (message: string) => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message } }, 400);
const permitted = () => currentUser().isAdmin ? ["READ", "WRITE", "CREATE", "MANAGE_SECURITY"] : ["READ"];
const validate = (content: unknown) => ({ errors: content === null || typeof content !== "object" || Array.isArray(content) ? [{ message: "app bar configuration must be an object", path: [] }] : [] });
const schemaOf = (content: unknown): unknown => {
	if (Array.isArray(content)) return { type: "array", items: content.length ? schemaOf(content[0]) : {} };
	if (content === null) return { type: "null" };
	if (typeof content === "object") return { type: "object", properties: Object.fromEntries(Object.entries(content as Record<string, unknown>).map(([key, value]) => [key, schemaOf(value)])), additionalProperties: true };
	return { type: typeof content };
};

export default {
	name: "gotham-appbar-config",
	prefix,
	handle: async (ctx) => {
		const action = ctx.path.slice(prefix.length + 1);
		const input = ctx.method === "PUT" ? await ctx.body() : {};
		const scope = input.scope ?? fallbackScope;
		const key = scopeKeyOf(scope);
		if (!key) return invalid("scope is required");
		await refreshAppConfigs();
		if (ctx.method === "GET" && (action === "type/schema" || action === "type/schema/scope")) {
			const definition = await kvGet<{ schema?: object; scope?: string }>("app-config-schema", name);
			if (action.endsWith("/scope")) return json(definition?.scope ?? configs[name].scope);
			const content = latest(name, key, configs[name].documents[0])?.content ?? {};
			return json(definition?.schema ?? schemaOf(content));
		}
		if (ctx.method === "PUT" && (action === "validate" || action === "validate-content")) {
			const content = action === "validate" ? input.writePayload?.content ?? input.content : input.content ?? input;
			return json(validate(content));
		}
		if (ctx.method === "PUT" && (action === "reset" || action === "import-marketplace-payload")) {
			if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			const documentId = input.documentId ?? configs[name].documents[0];
			const content = action === "reset" ? {} : input.payload?.content ?? input.payload ?? input.content;
			if (validate(content).errors.length) return invalid("payload content must be an object");
			const revision = append(name, key, documentId, { content, author: currentUser().id, timestamp: new Date().toISOString(), message: action });
			await flushAppConfigs();
			return json({ history: { version: revision.version, author: revision.author, timestamp: revision.timestamp, message: revision.message } });
		}
		if (ctx.method === "PUT" && action === "document/full") {
			const documents = documentIds(name, key).map((documentId) => {
				const revision = latest(name, key, documentId);
				return { documentId, ...(revision ? { content: revision.content } : {}), metadata: { locator: { documentId, scopeId: scope, ...(revision ? { version: revision.version } : {}) }, permissions: permitted() } };
			});
			const offset = Math.max(0, Number(ctx.url.searchParams.get("pagingToken")) || 0);
			const size = Math.max(1, Number(ctx.url.searchParams.get("pageSize")) || 20);
			return json({ documents: documents.slice(offset, offset + size), ...(offset + size < documents.length ? { pagingToken: String(offset + size) } : {}) });
		}
		const match = /^document\/([^/]+)(?:\/([^/]+))?$/.exec(action);
		if (ctx.method === "GET" && match) {
			const documentId = decodeURIComponent(match[1]);
			if (!history(name, key, documentId).length) return json({ errorCode: "NOT_FOUND", errorName: "ApplicationConfig:DocumentNotFound" }, 404);
			const operation = match[2] === "history" ? "document/history" : "document/load";
			return gfis.handle({ ...ctx, method: "PUT", path: `/gfis/api/application/configs/custom/${name}/${operation}`, body: async () => ({ scope, documentId, ...(match[2] && match[2] !== "history" ? { version: match[2] } : {}), pageSize: Number(ctx.url.searchParams.get("pageSize")) || 20, startingAfterVersion: ctx.url.searchParams.get("startingAfterVersion") ?? undefined }) });
		}
		const result = await gfis.handle({ ...ctx, path: `/gfis/api/application/configs/custom/${name}/${action}`, body: async () => ({ ...input, scope }) });
		if (action === "write" && result?.ok) await flushAppConfigs();
		return result;
	},
} satisfies Service;

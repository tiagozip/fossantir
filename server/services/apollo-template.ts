import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Template = { templateId: string; spaceId: string; name: string; configuration: Record<string, unknown>; version: number; ownerId: string; applications: Application[] };
type Application = { applicationId: string; targetSpaceId: string; state: "APPLIED" | "UNAPPLIED"; configuration: Record<string, unknown>; templateVersion: number };
type State = { templates: Template[] };
const namespace = "apollo-template";
const load = async (): Promise<State> => (await kvGet<State>(namespace, "state")) ?? { templates: [] };
const change = async <T>(fn: (state: State) => T) => {
	await migrate();
	return transaction(async () => {
		await pg`select pg_advisory_xact_lock(711005)`;
		const state = await load();
		const result = fn(state);
		await kvSet(namespace, "state", state);
		return result;
	});
};
const lookup = (state: State, spaceId: string, templateId: string) => state.templates.find((template) => template.spaceId === spaceId && template.templateId === templateId);
const missing = (id: string) => resourceNotFound("ApolloTemplate:TemplateNotFound", { templateId: id });
const editable = (template: Template) => currentUser().isAdmin || template.ownerId === currentUser().id;
const page = (items: unknown[], size: number, token: string | null) => {
	const offset = token ? Math.max(0, Number(token) || 0) : 0;
	return { templates: items.slice(offset, offset + size), nextPageToken: offset + size < items.length ? String(offset + size) : null };
};

export default {
	name: "apollo-template",
	prefix: "/ai-fde/api/template/spaces",
	handle: async ({ path, method, url, body }) => {
		const parts = path.slice("/ai-fde/api/template/spaces/".length).split("/").map(decodeURIComponent);
		const [spaceId, group, templateId, action, extra] = parts;
		if (!spaceId || group !== "templates" || extra !== undefined) return;
		const input = method === "GET" || method === "DELETE" ? {} : await body();
		if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument("ApolloTemplate:InvalidBody");
		if (parts.length === 3 && templateId === "batch-get" && method === "POST") {
			const ids = input.templateIds ?? input.ids;
			if (!Array.isArray(ids)) return invalidArgument("ApolloTemplate:InvalidTemplateIds");
			const state = await load();
			return json({ templates: ids.map((id: string) => lookup(state, spaceId, id)).filter(Boolean) });
		}
		if (parts.length === 2) {
			if (method === "GET") {
				const state = await load();
				const size = Math.min(1000, Math.max(1, Number(url.searchParams.get("pageSize")) || 100));
				return json(page(state.templates.filter((item) => item.spaceId === spaceId), size, url.searchParams.get("pageToken")));
			}
			if (method === "POST") {
				if (typeof input.name !== "string" || !input.name.trim()) return invalidArgument("ApolloTemplate:NameRequired");
				const template = await change((state) => {
					const item: Template = { templateId: crypto.randomUUID(), spaceId, name: input.name, configuration: input, version: 1, ownerId: currentUser().id, applications: [] };
					state.templates.push(item);
					return item;
				});
				return json(template);
			}
			return;
		}
		if (!templateId) return;
		if (action === "management" && method === "POST") {
			const ids = input.templateIds;
			if (ids !== undefined && (!Array.isArray(ids) || !ids.every((id) => typeof id === "string"))) return invalidArgument("ApolloTemplate:InvalidTemplateIds");
			const { templates } = await load();
			const management = templates.filter((item) => !ids || ids.includes(item.templateId)).flatMap((item) =>
				item.applications.filter((app) => app.targetSpaceId === spaceId && app.state === "APPLIED" && Object.hasOwn(app.configuration, templateId)).map((app) => ({ templateId: item.templateId, sourceSpaceId: item.spaceId, applicationId: app.applicationId })));
			return json({ management });
		}
		if (parts.length === 3) {
			if (method === "GET") {
				const template = lookup(await load(), spaceId, templateId);
				return template ? json(template) : missing(templateId);
			}
			if (method === "PUT") {
				const template = await change((state) => {
					const item = lookup(state, spaceId, templateId);
					if (!item || !editable(item)) return item ? null : undefined;
					if (typeof input.name === "string") item.name = input.name;
					item.configuration = { ...item.configuration, ...input };
					item.version++;
					return item;
				});
				return template === null ? permissionDenied("ApolloTemplate:NotEditable") : template ? json(template) : missing(templateId);
			}
			if (method === "DELETE") {
				const removed = await change((state) => {
					const index = state.templates.findIndex((item) => item.spaceId === spaceId && item.templateId === templateId);
					if (index < 0) return false;
					if (!editable(state.templates[index])) return null;
					state.templates.splice(index, 1);
					return true;
				});
				return removed === null ? permissionDenied("ApolloTemplate:NotEditable") : removed ? new Response(null, { status: 204 }) : missing(templateId);
			}
		}
		if (parts.length !== 4) return;
		const template = lookup(await load(), spaceId, templateId);
		if (!template) return missing(templateId);
		if (method === "GET") {
			if (action === "editable") return json({ editable: editable(template), templateId: template.templateId, version: template.version });
			if (action === "applications") return json({ applications: template.applications });
			if (action === "application-status") return json({ applications: template.applications, applied: template.applications.filter((app) => app.state === "APPLIED").length });
		}
		if (method !== "POST") return;
		if (action === "validate") {
			const targets = input.targetSpaceIds;
			const errors = [];
			if (targets !== undefined && (!Array.isArray(targets) || targets.some((value) => typeof value !== "string" || !value.trim()))) errors.push({ message: "Invalid target space" });
			if (input.version !== undefined && input.version !== template.version) errors.push({ message: "Template version is out of date" });
			return json({ valid: errors.length === 0, errors, templateId: template.templateId, version: template.version });
		}
		if (["apply", "unapply", "update-applications"].includes(action ?? "")) {
			const targetSpaceId = input.targetSpaceId;
			if (typeof targetSpaceId !== "string" || !targetSpaceId.trim()) return invalidArgument("ApolloTemplate:TargetSpaceRequired");
			const result = await change((state) => {
				const item = lookup(state, spaceId, templateId);
				if (!item || !editable(item)) return item ? null : undefined;
				const existing = item.applications.find((app) => app.targetSpaceId === targetSpaceId);
				if (action === "unapply") {
					if (!existing) return;
					existing.state = "UNAPPLIED";
					return existing;
				}
				if (action === "update-applications" && existing?.state !== "APPLIED") return;
				if (existing) {
					existing.state = "APPLIED";
					existing.configuration = { ...item.configuration, ...existing.configuration, ...input };
					existing.templateVersion = item.version;
					return existing;
				}
				const app: Application = { applicationId: crypto.randomUUID(), targetSpaceId, state: "APPLIED", configuration: { ...item.configuration, ...input }, templateVersion: item.version };
				item.applications.push(app);
				return app;
			});
			return result === null ? permissionDenied("ApolloTemplate:NotEditable") : result ? json(result) : resourceNotFound("ApolloTemplate:ApplicationNotFound", { targetSpaceId, templateId });
		}
	},
} satisfies Service;

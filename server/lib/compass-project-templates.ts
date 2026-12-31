import { kvGet, kvSet, pg } from "../db";
import { authorize, requireWrite } from "./access";
import { invalidArgument, resourceNotFound } from "./conjure";
import { byRid, me, now } from "./store";
import { type Ctx, json } from "../router";

const store = "compass:project-templates";
type Template = Record<string, unknown> & { rid: string; namespaceRid: string; name: string; createdBy: string; createdAt: string };
const invalid = () => invalidArgument("TemplateService:InvalidProjectTemplate");
const missing = (rid: string) => resourceNotFound("TemplateService:ProjectTemplateNotFound", { templateRid: rid });
const visible = async (rows: Template[]) => {
	const result: Template[] = [];
	for (const row of rows) if ((await authorize(row.namespaceRid)).allowed) result.push(row);
	return result;
};

export const projectTemplateRoute = async (path: string, method: string, body: Ctx["body"]) => {
	if (method === "PUT" && (path === "/batch/templates" || path === "/batch/templates/v2")) {
		const input = await body();
		const ids = Array.isArray(input) ? input : input?.templateRids;
		if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) return invalid();
		const rows = await pg`select value from kv where namespace = ${store} and key = any(${ids}::text[]) order by key`;
		const templates = Object.fromEntries((await visible(rows.map(row => row.value))).map(item => [item.rid, item]));
		return json(path.endsWith("/v2") ? { templates } : templates);
	}
	const list = /^\/templates\/namespace\/([^/]+)$/.exec(path);
	if (method === "GET" && list) {
		const namespaceRid = decodeURIComponent(list[1]);
		const rows = await pg`select value from kv where namespace = ${store} and value->>'namespaceRid' = ${namespaceRid} order by key`;
		return json(await visible(rows.map(row => row.value)));
	}
	if (path === "/templates" && method === "POST") {
		const input = await body();
		if (typeof input?.namespaceRid !== "string" || typeof input?.name !== "string" || !input.name.trim()) return invalid();
		const parent = byRid(input.namespaceRid);
		if (!parent || !["compass-folder", "compass-project"].includes(parent.type)) return resourceNotFound("TemplateService:NamespaceNotFound", { namespaceRid: input.namespaceRid });
		await requireWrite(parent.rid);
		const rid = `ri.compass.main.project-template.${crypto.randomUUID()}`;
		const template = { ...input, rid, namespaceRid: parent.rid, createdBy: me.id, createdAt: now() };
		await kvSet(store, rid, template);
		return json(template);
	}
	const single = /^\/templates\/([^/]+)$/.exec(path);
	if (!single || !["DELETE", "POST"].includes(method)) return;
	const rid = decodeURIComponent(single[1]);
	const existing = await kvGet<Template>(store, rid);
	if (!existing) return missing(rid);
	await requireWrite(existing.namespaceRid);
	if (method === "DELETE") {
		await pg`delete from kv where namespace = ${store} and key = ${rid}`;
		return new Response(null, { status: 204 });
	}
	const input = await body();
	if (!input || typeof input !== "object" || Array.isArray(input) || (input.name !== undefined && (typeof input.name !== "string" || !input.name.trim()))) return invalid();
	const patch = { ...input, rid, namespaceRid: existing.namespaceRid, createdAt: existing.createdAt, createdBy: existing.createdBy, updatedAt: now() };
	const [updated] = await pg`update kv set value = value || ${patch}::jsonb, updated_at = now() where namespace = ${store} and key = ${rid} returning value`;
	return updated ? json(updated.value) : missing(rid);
};

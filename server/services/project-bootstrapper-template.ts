import { kvGet, kvSet, pg } from "../db";
import { requireWrite } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid, flush, resources } from "../lib/store";
import { homeNamespaceRid } from "../lib/value-types";
import { json, type Ctx, type Service } from "../router";

type Template = { templateRid: string; templateName: string; expectedArguments: Record<string, unknown>; resolvedTemplateConfig: { rootResourceId: string; rootNode: { id: string; children: unknown[]; taskConfig: { displayName: string; config: { type: "createProject"; createProject: { name: string } } } } } };
const namespace = "project-bootstrapper-templates";
const blankRid = "ri.compass.main.project-template.blank";
const blank: Template = {
	templateRid: blankRid,
	templateName: "Blank project",
	expectedArguments: { project_name: { type: "string", string: {} } },
	resolvedTemplateConfig: {
		rootResourceId: "<project_name>",
		rootNode: { id: "project", children: [], taskConfig: { displayName: "Create project", config: { type: "createProject", createProject: { name: "<project_name>" } } } },
	},
};
const templateOf = async (rid: string) => {
	const found = await kvGet<Template>(namespace, rid);
	if (found || rid !== blankRid) return found;
	await kvSet(namespace, rid, blank);
	return blank;
};
const handle = async (ctx: Ctx, prefix: string) => {
	const path = ctx.path.slice(prefix.length);
	if (path === "/templates/namespaces" && ctx.method === "POST") {
		const input = await ctx.body();
		const requested = Array.isArray(input) ? input : input?.namespaceRids;
		if (requested !== undefined && (!Array.isArray(requested) || requested.some((rid: unknown) => typeof rid !== "string"))) return json({ errorName: "Default:InvalidArgument" }, 400);
		const rows = await pg`select rid from resources where rid = ${homeNamespaceRid} or type = 'compass-namespace' order by rid`;
		return json(rows.map((row) => row.rid).filter((rid) => requested === undefined || requested.includes(rid)));
	}
	if (path === "/templates" && ctx.method === "GET") {
		await templateOf(blankRid);
		const rows = await pg`select value from kv where namespace = ${namespace} order by key`;
		return json(rows.map((row) => row.value));
	}
	const match = /^\/(v2\/)?templates\/([^/]+)(\/execute)?$/.exec(path);
	if (!match) return undefined;
	const rid = decodeURIComponent(match[2]);
	const template = await templateOf(rid);
	if (!template) return resourceNotFound();
	if (!match[1] && !match[3] && ctx.method === "GET") return json(template);
	if (!match[3] || ctx.method !== "POST") return undefined;
	const input = await ctx.body();
	const root = template.resolvedTemplateConfig.rootNode;
	if (root.taskConfig.config.type !== "createProject" || root.children.length) return invalidArgument("Default:InvalidArgument", { message: "Unsupported template task" });
	const args = input?.arguments;
	const names = root.taskConfig.config.createProject.name.match(/<([^>]+)>/g) ?? [];
	const values = Object.fromEntries(names.map((name) => [name, args?.[name.slice(1, -1)]?.baseValue?.string]));
	if (Object.values(values).some((value) => typeof value !== "string")) return json({ errorName: "ProjectBootstrapper:TaskUnresolvedArguments" }, 400);
	const name = names.reduce((value, token) => value.replaceAll(token, values[token]), root.taskConfig.config.createProject.name).trim();
	if (!name || name.includes("/") || [".", ".."].includes(name)) return json({ errorName: "Compass:IllegalName" }, 400);
	const parentRid = input.namespaceRid ?? homeNamespaceRid;
	if (!byRid(parentRid)) return json({ errorName: "Compass:NotFound" }, 404);
	await requireWrite(parentRid);
	if (resources.some((resource) => resource.parent === parentRid && resource.name === name)) return json({ errorName: "Compass:DuplicateName" }, 409);
	const time = new Date().toISOString();
	const resource = { rid: `ri.compass.main.folder.${crypto.randomUUID()}`, name, type: "compass-project" as const, parent: parentRid, description: args?.project_description?.baseValue?.string ?? "", createdBy: currentUser().id, createdAt: time, updatedAt: time };
	resources.push(resource);
	await flush();
	return json({ resultTree: { type: "createdResources", createdResources: [resource.rid] } });
};
const service = (prefix: string): Service => ({ name: "project-bootstrapper-template", prefix, handle: (ctx) => handle(ctx, prefix) });
export default { ...service("/ai-fde/api"), prefix: "/ai-fde/api/templates" };
export const v2 = { ...service("/ai-fde/api"), prefix: "/ai-fde/api/v2/templates" };
export const projectBootstrapper = service("/project-bootstrapper/api");

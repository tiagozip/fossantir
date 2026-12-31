import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/issues/api";
type Template = Record<string, unknown> & { rid: string };
const namespace = "issue-templates";

const svc: Service = {
	name: "issue-templates",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		const match = rest.match(/^\/templates(?:\/([^/]+))?$/);
		if (!match) return undefined;
		if (method !== "GET" && !currentUser().isAdmin)
			return json(
				{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
				403,
			);
		const templates = (await kvGet<Record<string, Template>>(namespace, "state")) ?? {};
		const rid = match[1] ? decodeURIComponent(match[1]) : undefined;
		if (!rid && method === "GET") return json(Object.values(templates));
		if (!rid && method === "PUT") {
			const request = await body();
			if (!request || typeof request !== "object" || Array.isArray(request))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const template = { ...request, rid: `ri.issues.main.template.${crypto.randomUUID()}` };
			templates[template.rid] = template;
			await kvSet(namespace, "state", templates);
			return json(template);
		}
		if (!rid) return undefined;
		const template = templates[rid];
		if (!template) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { templateRid: rid } }, 404);
		if (method === "GET") return json(template);
		if (method === "DELETE") {
			delete templates[rid];
			await kvSet(namespace, "state", templates);
			return new Response(null, { status: 204 });
		}
		if (method !== "POST") return undefined;
		const request = await body();
		if (!request || typeof request !== "object" || Array.isArray(request))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		templates[rid] = { ...template, ...request, rid };
		await kvSet(namespace, "state", templates);
		return json(templates[rid]);
	},
};

export default svc;

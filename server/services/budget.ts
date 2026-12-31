import { kvGet, kvSet, pg, transaction } from "../db";
import { json, type Service } from "../router";
import { currentUser } from "../lib/current-user";
import { usageEvents } from "./usage-aggregator";

type Template = Record<string, unknown> & { budgetTemplateRid: string; enrollmentRid: string; limit: number; archived: boolean };
const load = async () => (await kvGet<Template[]>("usage-aggregator", "budget-templates")) ?? [];

export default {
	name: "budget",
	prefix: "/usage-aggregator/api/budget/enrollment",
	async handle(ctx) {
		const route = /^\/([^/]+)\/(instance|template(?:\/create|\/([^/]+)\/(edit|archive))?)$/.exec(ctx.path.slice(this.prefix.length));
		if (ctx.method !== "POST" || !route) return undefined;
		if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		const [, enrollment, target, rid, action] = route.map((value) => (value ? decodeURIComponent(value) : ""));
		return transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext(${'usage-aggregator/budget-templates'}))`;
		const templates = await load();
		const request = await ctx.body();
		if (target === "template/create") {
			const limit = Number(request?.limit ?? request?.amount);
			if (!Number.isFinite(limit) || limit < 0) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Budget:InvalidTemplate" }, 400);
			const created: Template = { ...request, limit, enrollmentRid: enrollment, budgetTemplateRid: `ri.usage-aggregator.main.budget-template.${crypto.randomUUID()}`, archived: false, createdAt: new Date().toISOString() };
			templates.push(created);
			await kvSet("usage-aggregator", "budget-templates", templates);
			return json(created);
		}
		if (action) {
			const found = templates.find((item) => item.enrollmentRid === enrollment && item.budgetTemplateRid === rid);
			if (!found) return json({ errorCode: "NOT_FOUND", errorName: "Budget:TemplateNotFound", parameters: { budgetTemplateRid: rid } }, 404);
			if (action === "archive") found.archived = true;
			else {
				const limit = request?.limit ?? request?.amount ?? found.limit;
				if (!Number.isFinite(Number(limit)) || Number(limit) < 0) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Budget:InvalidTemplate" }, 400);
				Object.assign(found, request, { enrollmentRid: enrollment, budgetTemplateRid: rid, limit: Number(limit), archived: found.archived });
			}
			await kvSet("usage-aggregator", "budget-templates", templates);
			return json(found);
		}
		const active = templates.filter((item) => item.enrollmentRid === enrollment && (Boolean(request?.includeArchived) || !item.archived));
		if (target === "template") return json({ budgetTemplates: active });
		const start = Date.parse(String(request?.startDate ?? "1970-01-01T00:00:00Z"));
		const end = Date.parse(String(request?.endDate ?? new Date().toISOString()));
		const events = usageEvents(Number.isFinite(start) ? start : 0, Number.isFinite(end) ? end : Date.now());
		const project = typeof request?.projectRid === "string" ? request.projectRid : undefined;
		const budgetInstances = active
			.filter((item) => !project || !item.projectRid || item.projectRid === project)
			.map((item) => {
				const consumed = events
					.filter((event) => (!project || event.project === project) && (!item.projectRid || event.project === item.projectRid) && (!item.dimension || event.dimension === item.dimension))
					.reduce((sum, event) => sum + event.amount, 0);
				return { budgetTemplateRid: item.budgetTemplateRid, enrollmentRid: enrollment, projectRid: project ?? item.projectRid ?? null, dimension: item.dimension ?? null, limit: item.limit, consumed, remaining: item.limit - consumed, exceeded: consumed > item.limit };
			});
		return json({ budgetInstances });
		});
	},
} satisfies Service;

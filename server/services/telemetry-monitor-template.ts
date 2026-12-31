import { pg, transaction } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";
import sentinel, { monitors } from "./object-sentinel";

const prefix = "/foundry-telemetry-service/api";
const registry = "/object-sentinel/api/registry/v0/monitors";
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const ridOf = (input: Record<string, unknown>) => input.monitorTemplateRid ?? input.rid;
const templateOf = async (rid: string) => (await pg`select producer_id, template from telemetry_monitor_templates where rid = ${rid}`)[0];
const readTemplate = (row: { producer_id: string; template: Record<string, unknown> }, decorated: boolean) => decorated ? { monitorTemplate: row.template, producerId: row.producer_id } : row.template;

const resolveMonitor = async (input: unknown) => {
	if (!object(input) || typeof input.monitorTemplateRid !== "string") return invalidArgument();
	const row = await templateOf(input.monitorTemplateRid);
	if (!row) return resourceNotFound();
	const template = row.template;
	const targetRid = input.targetRid;
	if (typeof targetRid === "string") await assertAccess(targetRid, WRITE);
	return {
		name: input.name ?? template.name,
		logic: input.logic ?? template.logic,
		metadata: { monitorTemplateRid: input.monitorTemplateRid, targetRid, parameters: input.parameters },
	};
};
const writeMonitor = async (ctx: Ctx, data: Awaited<ReturnType<typeof resolveMonitor>>, rid?: string) => {
	if (data instanceof Response) return data;
	const path = rid ? `${registry}/${encodeURIComponent(rid)}` : registry;
	const response = await sentinel.handle({ ...ctx, path, body: async () => data });
	if (!response?.ok) return response ?? resourceNotFound();
	const { locator } = await response.json();
	return { monitorRid: locator.rid, version: locator.version };
};

export default {
	name: "telemetry-monitor-template",
	prefix,
	async handle(ctx: Ctx) {
		const { method, body } = ctx;
		const rest = ctx.path.slice(prefix.length);
		const single = rest.match(/^\/monitor-templates(-decorated)?\/([^/]+)$/);
		if (method === "GET" && single) {
			const row = await templateOf(decodeURIComponent(single[2]));
			return row ? json(readTemplate(row, !!single[1])) : resourceNotFound();
		}
		if (method !== "POST" || !rest.startsWith("/monitor-templates")) return;
		const state = rest.match(/^\/monitor-templates\/state\/([^/]+)$/);
		if (state) {
			if (!currentUser().isAdmin) return permissionDenied();
			const input = await body();
			const templates: unknown = input?.monitorTemplates ?? input;
			if (!Array.isArray(templates) || !templates.every((item) => object(item) && typeof ridOf(item) === "string" && typeof item.name === "string")) return invalidArgument();
			const producer = decodeURIComponent(state[1]);
			return transaction(async () => {
				await pg`lock table telemetry_monitor_templates in share row exclusive mode`;
				const ids = templates.map(ridOf);
				if (new Set(ids).size !== ids.length) return invalidArgument();
				const [existing] = await pg`select rid from telemetry_monitor_templates where rid = any(${ids}::text[]) and producer_id <> ${producer} limit 1`;
				if (existing) return conflict();
				await pg`delete from telemetry_monitor_templates where producer_id = ${producer}`;
				for (const template of templates) {
					const rid = ridOf(template);
					await pg`insert into telemetry_monitor_templates (rid, producer_id, template) values (${rid}, ${producer}, ${template})`;
				}
				return json({ monitorTemplateRids: ids });
			});
		}
		if (rest === "/monitor-templates/get" || rest === "/monitor-templates-decorated/batch") {
			const input = await body();
			const ids = input?.monitorTemplateRids ?? input;
			if (!Array.isArray(ids) || ids.some((rid) => typeof rid !== "string")) return invalidArgument();
			const rows = await pg`select rid, producer_id, template from telemetry_monitor_templates where rid = any(${ids}::text[])`;
			return json({ monitorTemplates: Object.fromEntries(rows.map((row) => [row.rid, readTemplate(row, rest === "/monitor-templates-decorated/batch")])) });
		}
		const update = rest.match(/^\/monitor-templates\/update-monitor\/([^/]+)$/);
		if (update) {
			const rid = decodeURIComponent(update[1]);
			const previous = monitors.get(rid)?.versions.at(-1);
			if (!previous?.metadata.monitorTemplateRid) return resourceNotFound();
			if (!currentUser().isAdmin && previous.metadata.createdBy !== currentUser().id) return permissionDenied();
			if (typeof previous.metadata.targetRid === "string") await assertAccess(previous.metadata.targetRid, WRITE);
			const input = await body();
			if (!object(input)) return invalidArgument();
			const data = await resolveMonitor({ targetRid: previous.metadata.targetRid, parameters: previous.metadata.parameters, name: previous.name, logic: previous.logic, ...input, monitorTemplateRid: previous.metadata.monitorTemplateRid });
			const result = await writeMonitor(ctx, data, rid);
			return result instanceof Response ? result : json(result);
		}
		if (rest === "/monitor-templates/create-monitor") {
			const result = await writeMonitor(ctx, await resolveMonitor(await body()));
			return result instanceof Response ? result : json(result);
		}
		if (rest === "/monitor-templates/create-monitor/batch") {
			const input = await body();
			const requests = input?.requests ?? input;
			if (!Array.isArray(requests)) return invalidArgument();
			const data = await Promise.all(requests.map(resolveMonitor));
			for (const item of data) if (item instanceof Response) return item;
			const results = await Promise.all(data.map((item) => writeMonitor(ctx, item)));
			for (const result of results) if (result instanceof Response) return result;
			return json({ monitors: results });
		}
	},
} satisfies Service;

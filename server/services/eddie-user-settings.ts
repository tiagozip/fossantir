import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const suffix = "/pipeline-builder-settings";
const service: Service = {
	name: "pipeline-builder-user-settings",
	prefix: `/eddie/api${suffix}`,
	async handle({ path, method, body }) {
		if (!path.endsWith(suffix) || !["GET", "PUT"].includes(method)) return undefined;
		const key = `builder-user-settings:${currentUser().id}`;
		const settings = (await kvGet<Record<string, unknown>>("eddie", key)) ?? {
			edgeType: { type: "curved", curved: {} },
		};
		if (method === "PUT") {
			Object.assign(settings, await body());
			await kvSet("eddie", key, settings);
		}
		return json(settings);
	},
};

export default service;
export const aiFdeUserSettings: Service = {
	name: "ai-fde-pipeline-builder-user-settings",
	prefix: `/ai-fde/api${suffix}`,
	handle: (ctx) => service.handle(ctx),
};

import { kvGet, kvSet } from "../db";
import { json, type Service } from "../router";

const suffix = "/pipeline-backend-feature-flags";
const prefix = `/eddie/api${suffix}`;

const service = {
	name: "pipeline-backend-feature-flags",
	prefix,
	async handle({ path, method }) {
		const parts = path.slice(path.indexOf(suffix) + suffix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (parts.length !== 1 && parts.length !== 3) return undefined;
		const [rid, flag, action] = parts;
		if (!rid) return undefined;
		const key = `pipeline-feature-flags:${rid}`;
		const flags = (await kvGet<string[]>("eddie", key)) ?? [];
		if (method === "GET" && parts.length === 1) return json(flags);
		if (method !== "POST" || !flag || (action !== "enable" && action !== "disable")) return undefined;
		const next = action === "enable" ? [...new Set([...flags, flag])] : flags.filter((existing) => existing !== flag);
		await kvSet("eddie", key, next);
		return json(next);
	},
} satisfies Service;

export default service;

export const aiFdeFlags: Service = {
	name: "ai-fde-pipeline-backend-feature-flags",
	prefix: `/ai-fde/api${suffix}`,
	handle: (ctx) => service.handle(ctx),
};

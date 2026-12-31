import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";

type Check = { serviceId: string; id: string };
type Settings = { available: Check[]; enabled: Check[]; required: Record<string, Check[]> };
const namespace = "stemma-enabled-checks";
const prefix = "/stemma-pull-request/api/enabled-checks";
const read = async (rid: string): Promise<Settings> =>
	(await kvGet<Settings>(namespace, rid)) ?? { available: [], enabled: [], required: {} };
const required = (settings: Settings, branch: string) =>
	Object.hasOwn(settings.required, branch) ? settings.required[branch] : [];
const branchesOf = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((branch) => typeof branch === "string" && branch.length > 0);
const byBranch = (settings: Settings, branches: string[]) =>
	Object.fromEntries(branches.map((branch) => [branch, required(settings, branch)]));
const matches = (a: Check, b: Check) => a.serviceId === b.serviceId && a.id === b.id;
const toggle = (list: Check[], check: Check, enabled: boolean) =>
	[...list.filter((entry) => !matches(entry, check)), ...(enabled ? [check] : [])];

export default {
	name: "stemma-enabled-checks",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		if (method === "POST" && rest === "/required/batch") {
			const request = await body();
			if (!request || typeof request !== "object" || Array.isArray(request)) return invalidArgument();
			const entries = Object.entries(request);
			if (entries.some(([rid, branches]) => !rid || !branchesOf(branches))) return invalidArgument();
			const results: [string, Record<string, Check[]>][] = [];
			for (const [rid, branches] of entries) {
				await assertAccess(rid, READ);
				results.push([rid, byBranch(await read(rid), branches as string[])]);
			}
			return json(Object.fromEntries(results));
		}
		const match = /^\/(available|enabled|required)\/([^/]+)(?:\/([^/]+))?$/.exec(rest);
		if (method === "GET" && match) {
			const [, kind, rawRid, rawBranch] = match;
			if ((kind === "required") !== Boolean(rawBranch)) return undefined;
			const rid = decodeURIComponent(rawRid);
			await assertAccess(rid, READ);
			const settings = await read(rid);
			return json(rawBranch ? required(settings, decodeURIComponent(rawBranch)) : kind === "enabled" ? settings.enabled : settings.available);
		}
		if (method === "POST" && match?.[1] === "required" && !match[3]) {
			const branches = await body();
			if (!branchesOf(branches)) return invalidArgument();
			const rid = decodeURIComponent(match[2]);
			await assertAccess(rid, READ);
			return json(byBranch(await read(rid), branches));
		}
		if (method !== "PUT") return undefined;
		const enabledMatch = /^\/enabled\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(rest);
		const requiredMatch = /^\/required\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(rest);
		const update = enabledMatch ?? requiredMatch;
		if (!update) return undefined;
		const enabled = await body();
		if (typeof enabled !== "boolean") return invalidArgument();
		const rid = decodeURIComponent(update[1]);
		const check = { serviceId: decodeURIComponent(update[update.length - 2]), id: decodeURIComponent(update[update.length - 1]) };
		await assertAccess(rid, WRITE);
		await migrate();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${`${namespace}:${rid}`}))`;
			const settings = await read(rid);
			settings.available = toggle(settings.available, check, true);
			if (!requiredMatch) settings.enabled = toggle(settings.enabled, check, enabled);
			else {
				const branch = decodeURIComponent(requiredMatch[2]);
				settings.required = { ...settings.required, [branch]: toggle(required(settings, branch), check, enabled) };
				if (enabled) settings.enabled = toggle(settings.enabled, check, true);
			}
			await kvSet(namespace, rid, settings);
			return new Response(null, { status: 204 });
		});
	},
} satisfies Service;

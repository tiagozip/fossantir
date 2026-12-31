import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";

type State = { mode: string; isActivated: boolean };
type Settings = { mergeModeStates: State[]; defaultMergeMode: string };
const namespace = "stemma-merge-modes";
const modes = ["MERGE_FF", "MERGE_NO_FF", "SQUASH_AND_MERGE"];
const defaults = (): Settings => ({
		mergeModeStates: modes.map((mode) => ({ mode, isActivated: true })),
		defaultMergeMode: "MERGE_NO_FF",
	});
const read = async (rid: string): Promise<Settings> =>
	(await kvGet<Settings>(namespace, rid)) ?? defaults();

export default {
	name: "stemma-merge-modes",
	prefix: "/stemma-pull-request/api",
	async handle({ path, method, body }) {
		const rest = path.slice(this.prefix.length);
		if (method === "POST" && rest === "/repos/merge/modes/batch") {
			const request = await body();
			const rids = Array.isArray(request) ? request : request?.repositoryRids;
			if (!Array.isArray(rids) || rids.some((rid) => typeof rid !== "string" || !rid)) return invalidArgument("Default:InvalidArgument", { message: "Expected an array of repository rids" });
			for (const rid of new Set(rids as string[])) await assertAccess(rid, READ);
			await migrate();
			const rows = await pg`select key, value from kv where namespace = ${namespace} and key = any(${rids as string[]}::text[])`;
			const settings = new Map(rows.map((row) => [row.key as string, row.value as Settings]));
			return json(Object.fromEntries(rids.map((rid: string) => [rid, settings.get(rid) ?? defaults()])));
		}
		const match = /^\/repos\/([^/]+)\/merge\/modes(?:\/(default))?$/.exec(rest);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		if (method === "GET" && !match[2]) {
			await assertAccess(rid, READ);
			return json(await read(rid));
		}
		if (method !== "PUT") return undefined;
		const patch = await body();
		const mode = typeof patch === "string" ? patch : patch?.mode;
		if (!modes.includes(mode)) return invalidArgument("Default:InvalidArgument", { mode });
		await assertAccess(rid, WRITE);
		await migrate();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${`${namespace}:${rid}`}))`;
			const settings = await read(rid);
			if (match[2]) {
				if (!settings.mergeModeStates.some((state) => state.mode === mode && state.isActivated)) return invalidArgument("Default:InvalidArgument", { message: "Default mode must be active" });
				settings.defaultMergeMode = mode;
			} else {
				if (typeof patch.isActivated !== "boolean") return invalidArgument("Default:InvalidArgument", { message: "isActivated must be boolean" });
				const states = settings.mergeModeStates.map((state) => state.mode === mode ? { mode, isActivated: patch.isActivated } : state);
				const fallback = states.find((state) => state.isActivated);
				if (!fallback) return invalidArgument("Default:InvalidArgument", { message: "At least one mode must be active" });
				settings.mergeModeStates = states;
				if (!states.some((state) => state.mode === settings.defaultMergeMode && state.isActivated)) settings.defaultMergeMode = fallback.mode;
			}
			await kvSet(namespace, rid, settings);
			return json(settings);
		});
	},
} satisfies Service;

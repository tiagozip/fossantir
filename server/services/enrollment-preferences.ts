import { kvGet, kvSet, pg, transaction } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { enrollmentExists } from "../lib/enrollment-store";
import { json, type Service } from "../router";
import { loadConfigurations } from "./backpack";

type Setting = { defaultValue?: unknown; groupRules: unknown[] };
type State = { crossApp: Record<string, Setting>; app: Record<string, Record<string, Setting>> };
const prefix = "/backpack-rest/api/enrollment-preferences";
const namespace = "enrollment-preference-settings";
const fields = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const load = async (rid: string): Promise<State> => (await kvGet<State>(namespace, rid)) ?? { crossApp: {}, app: {} };
const changesValid = (value: unknown): value is Array<{ preferenceId: string; setting?: Setting | null }> =>
	Array.isArray(value) && value.every((entry) => typeof entry?.preferenceId === "string" && (entry.setting == null || Array.isArray(entry.setting.groupRules)));
const apply = (target: Record<string, Setting>, changes: Array<{ preferenceId: string; setting?: Setting | null }>) => {
	for (const { preferenceId, setting } of changes) {
		if (setting == null) delete target[preferenceId];
		else target[preferenceId] = setting;
	}
};
const selected = <T>(settings: Record<string, T>, ids: unknown) =>
	Object.fromEntries(Object.entries(settings).filter(([id]) => !Array.isArray(ids) || !ids.length || ids.includes(id)));
const enrollmentLevels = <T extends { levels: string[] }>(value: T) => ({ ...value, levels: [...new Set([...value.levels, "ORGANIZATION", "ENROLLMENT"])] });

export default {
	name: "enrollment-preferences", prefix,
	handle: async ({ path, method, body }) => {
		const match = path.slice(prefix.length).match(/^\/([^/]+)(?:\/(apps|cross-app|configurations\/cross-app\/categories|configurations\/cross-app\/preferences|configurations\/apps\/categories|configurations\/apps\/preferences))?$/);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		const scope = match[2] ?? "";
		if (!(await enrollmentExists(rid))) return resourceNotFound("ControlPanel:NotFound", { enrollmentRid: rid });
		if (!scope && method === "PUT") {
			if (!currentUser().isAdmin) return permissionDenied();
			const input = fields(await body());
			const app = fields(input.app);
			if (!changesValid(input.crossApp ?? []) || Object.values(app).some((value) => !changesValid(value))) return invalidArgument();
			return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${`${namespace}/${rid}`}))`;
			const state = await load(rid);
			apply(state.crossApp, input.crossApp as Array<{ preferenceId: string; setting?: Setting }> ?? []);
			for (const [id, changes] of Object.entries(app)) {
				state.app[id] ??= {};
				apply(state.app[id], changes as Array<{ preferenceId: string; setting?: Setting }>);
			}
			await kvSet(namespace, rid, state);
			return json({});
			});
		}
		const catalog = scope.startsWith("configurations/") ? await loadConfigurations() : undefined;
		if (scope === "configurations/cross-app/categories" && method === "GET" && catalog) {
			return json({ categories: catalog.crossAppCategories });
		}
		if (method !== "POST") return undefined;
		const state = await load(rid);
		const input = fields(await body());
		if (scope === "cross-app") return json({ settings: selected(state.crossApp, input.preferenceIds) });
		if (scope === "apps") {
			const filters = Array.isArray(input.filters) ? input.filters : [];
			return json({ settings: Object.fromEntries(filters.filter((f) => typeof f?.appId === "string").map((f) => [f.appId, selected(state.app[f.appId] ?? {}, f.preferenceIds)])) });
		}
		if (!catalog) return undefined;
		if (scope === "configurations/cross-app/preferences") {
			const ids = input.preferenceIds;
			return json({ preferences: Object.fromEntries(Object.entries(selected(catalog.crossAppPreferences, ids)).map(([id, value]) => [id, enrollmentLevels(value)])) });
		}
		if (scope === "configurations/apps/categories") {
			const ids = Array.isArray(input.appIds) ? input.appIds : [];
			return json({ categories: Object.fromEntries(ids.filter((id) => typeof id === "string" && catalog.appCategories[id]).map((id) => [id, catalog.appCategories[id]])) });
		}
		if (scope === "configurations/apps/preferences") {
			const filters = fields(input.filters);
			return json({ configurations: Object.fromEntries(Object.keys(filters).filter((id) => catalog.appPreferences[id]).map((id) => [id, Object.fromEntries(Object.entries(selected(catalog.appPreferences[id], fields(filters[id]).preferenceIds)).map(([preference, value]) => [preference, enrollmentLevels(value)]))])) });
		}
		return undefined;
	},
} satisfies Service;

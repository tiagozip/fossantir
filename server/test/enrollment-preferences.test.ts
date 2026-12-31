import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const routes = {
	"": `/backpack-rest/api/enrollment-preferences/${enrollmentRid}`,
	"/apps": `/backpack-rest/api/enrollment-preferences/${enrollmentRid}/apps`,
	"/cross-app": `/backpack-rest/api/enrollment-preferences/${enrollmentRid}/cross-app`,
	"/configurations/apps/categories": `/backpack-rest/api/enrollment-preferences/${enrollmentRid}/configurations/apps/categories`,
	"/configurations/apps/preferences": `/backpack-rest/api/enrollment-preferences/${enrollmentRid}/configurations/apps/preferences`,
	"/configurations/cross-app/categories": `/backpack-rest/api/enrollment-preferences/${enrollmentRid}/configurations/cross-app/categories`,
	"/configurations/cross-app/preferences": `/backpack-rest/api/enrollment-preferences/${enrollmentRid}/configurations/cross-app/preferences`,
};
const call = async (method: string, path: keyof typeof routes, value: unknown = {}, rid = enrollmentRid) => {
	const url = new URL(`/backpack-rest/api/enrollment-preferences/${rid}${path}`, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(value) });
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};
const data = async (method: string, path: keyof typeof routes, value: unknown = {}) => {
	const res = await call(method, path, value);
	expect(res.status).toBe(200);
	return res.json();
};

test("enrollment preferences persist, filter, remove and reuse catalog", async () => {
	const setting = { defaultValue: { type: "string", string: "dark" }, groupRules: [] };
	const other = { defaultValue: { type: "string", string: "light" }, groupRules: [] };
	await data("PUT", "", { crossApp: [{ preferenceId: "ca-dark-mode-id", setting }], app: { "control-panel-app": [{ preferenceId: "control-panel-dark-mode-id", setting: other }] } });
	expect(await data("POST", "/cross-app", {})).toEqual({ settings: { "ca-dark-mode-id": setting } });
	expect(await data("POST", "/cross-app", { preferenceIds: ["missing"] })).toEqual({ settings: {} });
	expect(await data("POST", "/apps", { filters: [{ appId: "control-panel-app", preferenceIds: ["control-panel-dark-mode-id"] }, { appId: "none" }] })).toEqual({ settings: { "control-panel-app": { "control-panel-dark-mode-id": other }, none: {} } });
	const crossCategories = await data("GET", "/configurations/cross-app/categories");
	expect(crossCategories.categories.some((c: { preferences: string[] }) => c.preferences.includes("ca-dark-mode-id"))).toBe(true);
	const crossConfigs = await data("POST", "/configurations/cross-app/preferences", { preferenceIds: ["ca-dark-mode-id"] });
	expect(Object.keys(crossConfigs.preferences)).toEqual(["ca-dark-mode-id"]);
	expect(crossConfigs.preferences["ca-dark-mode-id"].levels).toContain("ENROLLMENT");
	expect(await data("POST", "/configurations/cross-app/preferences", { preferenceIds: ["unknown"] })).toEqual({ preferences: {} });
	const categories = await data("POST", "/configurations/apps/categories", { appIds: ["control-panel-app", "unknown"] });
	expect(Object.keys(categories.categories)).toEqual(["control-panel-app"]);
	const configs = await data("POST", "/configurations/apps/preferences", { filters: { "control-panel-app": {}, unknown: {} } });
	expect(configs.configurations["control-panel-app"]["control-panel-dark-mode-id"].field.type).toBe("overrides");
	expect(await data("POST", "/configurations/apps/categories", { appIds: ["unknown"] })).toEqual({ categories: {} });
	expect(await data("POST", "/configurations/apps/preferences", { filters: { "control-panel-app": { preferenceIds: ["unknown"] } } })).toEqual({ configurations: { "control-panel-app": {} } });
	expect((await call("PUT", "", { crossApp: [{ preferenceId: "invalid", setting: { groupRules: "not-an-array" } }] })).status).toBe(400);
	expect(await data("POST", "/cross-app", {})).toEqual({ settings: { "ca-dark-mode-id": setting } });
	expect(await kvGet("enrollment-preference-settings", enrollmentRid)).toMatchObject({ crossApp: { "ca-dark-mode-id": setting }, app: { "control-panel-app": { "control-panel-dark-mode-id": other } } });
	await data("PUT", "", { crossApp: [{ preferenceId: "ca-dark-mode-id" }], app: { "control-panel-app": [{ preferenceId: "control-panel-dark-mode-id" }] } });
	expect(await data("POST", "/cross-app", {})).toEqual({ settings: {} });
	expect(await data("POST", "/apps", { filters: [{ appId: "control-panel-app" }] })).toEqual({ settings: { "control-panel-app": {} } });
	const otherSetting = { defaultValue: { type: "string", string: "light" }, groupRules: [{ groupId: "group-1", value: { type: "string", string: "dark" } }] };
	const otherEnrollment = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
	const createUrl = new URL("/control-panel/api/admin/enrollment/v2/create", "http://localhost");
	const created = await (await dispatch(new Request(createUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Preferences customer", host: `${otherEnrollment}.test` }) }), createUrl, createUrl.pathname))?.json();
	expect((await call("PUT", "", { crossApp: [{ preferenceId: "ca-dark-mode-id", setting: otherSetting }] }, created.rid)).status).toBe(200);
	expect(await (await call("POST", "/cross-app", {}, created.rid)).json()).toEqual({ settings: { "ca-dark-mode-id": otherSetting } });
	expect(await data("POST", "/cross-app", {})).toEqual({ settings: {} });
	expect((await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("PUT", "", {}))).status).toBe(403);
	expect(await (await call("GET", "/configurations/cross-app/categories", {}, "ri.control-panel.main.enrollment.missing")).json()).toMatchObject({ errorName: "ControlPanel:NotFound" });
	const category = { id: "custom-category", preferences: ["custom-preference"] };
	const field = { type: "timezone", timezone: { subfields: [] } };
	const prior = await kvGet("backpack-configurations", "default");
	try {
		await kvSet("backpack-configurations", "default", { crossAppCategories: [category], crossAppPreferences: { "custom-preference": { levels: ["USER"], field } }, appCategories: { "custom-app": [category] }, appPreferences: { "custom-app": { "custom-preference": { levels: ["USER"], field } } } });
		expect(await data("GET", "/configurations/cross-app/categories")).toEqual({ categories: [category] });
		expect((await data("POST", "/configurations/cross-app/preferences", { preferenceIds: ["custom-preference"] })).preferences["custom-preference"].levels).toEqual(["USER", "ORGANIZATION", "ENROLLMENT"]);
		expect(await data("POST", "/configurations/apps/categories", { appIds: ["custom-app"] })).toEqual({ categories: { "custom-app": [category] } });
		expect((await data("POST", "/configurations/apps/preferences", { filters: { "custom-app": { preferenceIds: ["custom-preference"] } } })).configurations["custom-app"]["custom-preference"].levels).toEqual(["USER", "ORGANIZATION", "ENROLLMENT"]);
	} finally {
		if (prior === undefined) await pg`delete from kv where namespace = 'backpack-configurations' and key = 'default'`;
		else await kvSet("backpack-configurations", "default", prior);
	}
});

test("concurrent patches preserve both preference scopes", async () => {
	const setting = { defaultValue: { type: "string", string: "system" }, groupRules: [] };
	const preferenceId = `local-${crypto.randomUUID()}`;
	const appId = "control-panel-app";
	try {
		await Promise.all([
			data("PUT", "", { crossApp: [{ preferenceId, setting }] }),
			data("PUT", "", { app: { [appId]: [{ preferenceId, setting }] } }),
		]);
		expect(await data("POST", "/cross-app", { preferenceIds: [preferenceId] })).toEqual({ settings: { [preferenceId]: setting } });
		expect(await data("POST", "/apps", { filters: [{ appId, preferenceIds: [preferenceId] }] })).toEqual({ settings: { [appId]: { [preferenceId]: setting } } });
	} finally {
		await data("PUT", "", { crossApp: [{ preferenceId }], app: { [appId]: [{ preferenceId }] } });
	}
});

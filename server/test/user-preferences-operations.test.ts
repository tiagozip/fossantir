import { beforeAll, expect, test } from "bun:test";
import { preferencesEndpoint } from "../../scripts/operations/preferences-endpoints";
import { kvGet, kvSet } from "../db";
import { createGroup, createUser, deleteGroup, deleteUser, setUserGroups } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { loadServices } from "../router";
import backpack from "../services/backpack";
import hubble from "../services/hubble";
import { operationRequest as call } from "./operation-request";
import { routedOperationRequest as routed } from "./routed-operation-request";

beforeAll(async () => {
	await loadServices();
});

const member = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false, roles: [] };
const pref = { tablePreferences: [{ appliesTo: { type: "searchResults" } }] };
const v2 = { tablePreferences: [{ appliesTo: { type: "objectViewSection" } }] };

test("preferences inventory binds Hubble and Backpack operations separately", () => {
	for (const path of ["/user-preferences", "/user-preferences/global", "/user-preferences/v2", "/user-preferences/v2/global"]) {
		expect(preferencesEndpoint("UserPreferencesService", path)).toBe("hubbleApi");
	}
	for (const path of ["/user-preferences/overrides/apps/{appId}", "/user-preferences/overrides/on-behalf-of", "/user-preferences/test-evaluate"]) {
		expect(preferencesEndpoint("UserPreferencesService", path)).toBe("backpack-rest");
	}
});

test("hubble stores independent versioned and caller-specific table preferences", async () => {
	await call(hubble, "/hubble-server/api/user-preferences", "POST", pref);
	await call(hubble, "/hubble-server/api/user-preferences/v2", "PUT", v2);
	expect(await call(hubble, "/hubble-server/api/user-preferences")).toEqual(pref);
	expect(await call(hubble, "/hubble-server/api/user-preferences/v2")).toEqual(v2);
	expect(await kvGet("hubble", "preferences")).toMatchObject({
		[`user:v2:${fallbackUser.id}`]: v2,
	});
	await userContext.run(member, async () => {
		expect(await call(hubble, "/hubble-server/api/user-preferences")).toEqual({ tablePreferences: [] });
		await call(hubble, "/hubble-server/api/user-preferences", "POST", v2);
		await call(hubble, "/hubble-server/api/user-preferences/v2", "PUT", pref);
		expect(await call(hubble, "/hubble-server/api/user-preferences")).toEqual(v2);
		expect(await call(hubble, "/hubble-server/api/user-preferences/v2")).toEqual(pref);
		await call(hubble, "/hubble-server/api/user-preferences", "DELETE");
		expect(await call(hubble, "/hubble-server/api/user-preferences")).toEqual({ tablePreferences: [] });
		expect(await call(hubble, "/hubble-server/api/user-preferences/v2")).toEqual({ tablePreferences: [] });
		const stored = await kvGet<Record<string, unknown>>("hubble", "preferences");
		expect(stored).not.toHaveProperty(`user:${member.id}`);
		expect(stored).not.toHaveProperty(`user:v2:${member.id}`);
		expect(stored?.[`user:v2:${fallbackUser.id}`]).toEqual(v2);
	});
	expect(await call(hubble, "/hubble-server/api/user-preferences/v2")).toEqual(v2);
	expect(await call(hubble, "/hubble-server/api/user-preferences")).toEqual(pref);
	await call(hubble, "/hubble-server/api/user-preferences", "DELETE");
	expect(await call(hubble, "/hubble-server/api/user-preferences")).toEqual({ tablePreferences: [] });
	expect(await call(hubble, "/hubble-server/api/user-preferences/v2")).toEqual({ tablePreferences: [] });
});

test("hubble global preferences can be read by members but changed only by admins", async () => {
	await call(hubble, "/hubble-server/api/user-preferences/global", "POST", pref);
	await call(hubble, "/hubble-server/api/user-preferences/v2/global", "PUT", v2);
	expect(await kvGet("hubble", "preferences")).toMatchObject({ global: pref, "global:v2": v2 });
	await userContext.run(member, async () => {
		await call(hubble, "/hubble-server/api/user-preferences/global", "POST", v2, 403);
		await call(hubble, "/hubble-server/api/user-preferences/v2/global", "PUT", pref, 403);
		expect(await call(hubble, "/hubble-server/api/user-preferences/global")).toEqual(pref);
		expect(await call(hubble, "/hubble-server/api/user-preferences/v2/global")).toEqual(v2);
	});
});

test("backpack configurations reflect the stored catalog and request filters", async () => {
	const key = "backpack-configurations";
	const previous = await kvGet(key, "default");
	const category = { id: "test-category", preferences: ["test-preference"] };
	const config = { levels: ["USER"], field: { type: "timezone", timezone: { subfields: [] } } };
	const preferences = { "test-preference": config, "other-preference": config };
	try {
		await kvSet(key, "default", {
			crossAppCategories: [category],
			crossAppPreferences: preferences,
			appCategories: { "test-app": [category] },
			appPreferences: { "test-app": preferences },
		});
		expect(await call(backpack, "/backpack-rest/api/user-preferences/configurations/cross-app/categories")).toEqual({
			categories: [category],
		});
		const filter = { preferenceIds: ["test-preference"] };
		expect(
			await call(backpack, "/backpack-rest/api/user-preferences/configurations/cross-app/preferences", "POST", filter),
		).toEqual({ preferences: { "test-preference": config } });
		expect(
			await call(backpack, "/backpack-rest/api/user-preferences/configurations/apps/categories", "POST", {
				appIds: ["test-app", "missing"],
			}),
		).toEqual({ categories: { "test-app": [category] } });
		expect(
			await call(backpack, "/backpack-rest/api/user-preferences/configurations/apps/preferences", "POST", {
				filters: { "test-app": filter },
			}),
		).toEqual({ configurations: { "test-app": { "test-preference": config } } });
	} finally {
		if (previous) await kvSet(key, "default", previous);
		else await kvSet(key, "default", {});
	}
});

test("backpack app and delegated overrides use the same caller-scoped store", async () => {
	const override = { preferenceId: "color", value: { type: "string", string: "teal" } };
	const appPath = "/backpack-rest/api/user-preferences/overrides/apps/test-app";
	const delegatePath = "/backpack-rest/api/user-preferences/overrides/on-behalf-of";
	const read = () =>
		call(backpack, "/backpack-rest/api/user-preferences/overrides/apps", "POST", {
			filters: [{ appId: "test-app" }],
		});
	await userContext.run(member, async () => {
		await call(backpack, appPath, "PUT", { overrides: [override] });
		expect((await read()).overrides["test-app"]).toEqual([override]);
		expect(await kvGet("backpack-overrides", member.id)).toMatchObject({
			app: { "test-app": { color: override.value } },
		});
		await call(backpack, delegatePath, "PUT", { userId: fallbackUser.id }, 403);
	});
	await call(backpack, delegatePath, "PUT", {
		userId: member.id,
		overrides: { app: { "test-app": [{ ...override, value: null }] } },
	});
	expect((await userContext.run(member, read)).overrides["test-app"]).toEqual([]);
	expect(await kvGet("backpack-overrides", member.id)).toMatchObject({ app: { "test-app": {} } });
});

test("backpack preview resolves stored group memberships and falls back to defaults", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const group = await createGroup(`prefs-ops-${suffix}`);
	const user = await createUser({
		username: `prefs-user-${suffix}`,
		displayName: "Prefs User",
		email: `prefs-${suffix}@example.com`,
	});
	try {
		await setUserGroups(user.id, [group.id]);
		const value = { type: "string", string: "dark" };
		const defaultValue = { type: "string", string: "system" };
		const preferences = [
			{ app: { groupRules: [{ groupId: group.id, value }] }, crossApp: { defaultValue } },
			{},
		];
		const preview = (subject: unknown) =>
			call(backpack, "/backpack-rest/api/user-preferences/test-evaluate", "POST", { subject, preferences });
		expect((await preview({ type: "userId", userId: user.id })).results).toEqual([
			{ source: { type: "groupRule", groupRule: { index: 0, level: "APP", value } } },
			{},
		]);
		expect((await preview({ type: "userId", userId: member.id })).results).toEqual([
			{ source: { type: "defaultValue", defaultValue: { level: "CROSS_APP", value: defaultValue } } },
			{},
		]);
		expect(
			(
				await routed("/backpack-rest/api/user-preferences/test-evaluate", "POST", {
					subject: { type: "groupId", groupId: group.id },
					preferences,
				})
			).results,
		).toEqual([{ source: { type: "groupRule", groupRule: { index: 0, level: "APP", value } } }, {}]);
	} finally {
		await deleteUser(user.id);
		await deleteGroup(group.id);
	}
});

test("router dispatches Hubble and Backpack user preference paths to their services", async () => {
	const caller = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false, roles: [] };
	await userContext.run(caller, async () => {
		await routed("/hubble-server/api/user-preferences", "POST", pref);
		await routed("/hubble-server/api/user-preferences/v2", "PUT", v2);
		expect(await routed("/hubble-server/api/user-preferences")).toEqual(pref);
		expect(await routed("/hubble-server/api/user-preferences/v2")).toEqual(v2);
		await routed("/hubble-server/api/user-preferences", "DELETE");
		expect(await routed("/hubble-server/api/user-preferences")).toEqual({ tablePreferences: [] });
		await routed("/backpack-rest/api/user-preferences/overrides/apps/routed-app", "PUT", {
			overrides: [{ preferenceId: "density", value: { type: "string", string: "compact" } }],
		});
	});
	await routed("/backpack-rest/api/user-preferences/overrides/on-behalf-of", "PUT", {
		userId: caller.id,
		overrides: { app: { "routed-app": [{ preferenceId: "density", value: null }] } },
	});
	expect(await kvGet("backpack-overrides", caller.id)).toMatchObject({ app: { "routed-app": {} } });
});

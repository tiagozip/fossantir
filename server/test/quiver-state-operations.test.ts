import { expect, test } from "bun:test";
import quiver from "../services/quiver";

const call = async (path: string, payload?: unknown, method = "POST") => {
	const url = new URL(`http://localhost/quiver/api${path}`);
	const response = await quiver.handle({ path: url.pathname, url, req: new Request(url, { method }), method, body: async () => payload });
	expect(response?.status).toBeLessThan(300);
	return response!;
};

test("state service persists immutable drafts and translated revisions", async () => {
	const analysis = await (await call("/analysis/v1/create", { value: "{}" })).json();
	const draft = await (await call("/state/v1", { analysisRid: analysis.rid, value: JSON.stringify({ charts: { count: 7 } }) })).json();
	const original = await (await call(`/state/v1/${draft.id}`, undefined, "GET")).json();
	expect(JSON.parse(original.value).charts.count).toBe(7);
	const translated = await (await call(`/state/v1/saveTranslatedState/${draft.id}`, { stateValue: { value: JSON.stringify({ charts: { count: 12 } }) } })).json();
	expect(translated.stateValue.prevKey).toBe(draft.id);
	const read = await (await call(`/state/v1/getTranslatedState/${translated.stateValue.id}`, { constraints: [] })).json();
	expect(JSON.parse(read.stateValue.value).charts.count).toBe(12);
	expect((await (await call(`/state/v1/${draft.id}`, undefined, "GET")).json()).value).toBe(original.value);
});

test("user configuration stores independent config types and overwrites values", async () => {
	for (const [configType, configuration] of [["USER_PREFERENCES", { theme: "dark" }], ["ANALYSIS_SETTINGS", { precision: 4 }]] as const) {
		await call("/user-configuration-service/v1/setUserConfiguration", { configType, configuration });
		expect(await (await call("/user-configuration-service/v1/getUserConfiguration", { configType })).json()).toEqual({ userSettings: configuration });
	}
	await call("/user-configuration-service/v1/setUserConfiguration", { configType: "USER_PREFERENCES", configuration: { theme: "light" } });
	expect(await (await call("/user-configuration-service/v1/getUserConfiguration", { configType: "USER_PREFERENCES" })).json()).toEqual({ userSettings: { theme: "light" } });
});

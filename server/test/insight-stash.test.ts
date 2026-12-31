import { beforeAll, expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, data: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(data),
	});
	const res = await dispatch(req, url, path);
	if (!res) throw new Error(`Unhandled: ${path}`);
	return res;
};

test("saved analyses round trip and only their creator can publish them", async () => {
	const save = "/hubble-server/api/insight/stash/save";
	const load = "/hubble-server/api/insight/stash/load";
	const visibility = "/hubble-server/api/insight/stash/update-visibility";
	const analysis = { analysisSteps: [{ type: "filter" }], layoutConfigs: [] };
	const objectSetRid = "ri.object-set.main.object-set.stash-test";
	const objectTypeRids = ["ri.ontology.main.object-type.stash-test"];
	const saved = await call(save, { analysis, temporaryObjectSetRid: objectSetRid, objectTypeRids });
	expect(saved.status).toBe(200);
	const { locator } = await saved.json();
	expect(await (await call(load, { locator })).json()).toEqual({
		analysis,
		objectSetRid,
		objectTypeRids,
		isCreator: true,
		isPublic: false,
	});
	const asReader = <T>(fn: () => T) => userContext.run({ ...fallbackUser, id: "reader", isAdmin: false }, fn);
	const denied = await asReader(() => call(load, { locator }));
	expect(denied.status).toBe(403);
	expect((await denied.json()).errorName).toBe("Insight:WorkbookStashPermissionDenied");
	expect((await asReader(() => call(visibility, { locator, isPublic: true }))).status).toBe(403);
	expect((await call(visibility, { locator, isPublic: true })).status).toBe(204);
	expect(await asReader(async () => (await call(load, { locator })).json())).toEqual({
		analysis,
		objectSetRid,
		objectTypeRids,
		isCreator: false,
		isPublic: true,
	});
	expect((await call(visibility, { locator, isPublic: false })).status).toBe(204);
	expect((await asReader(() => call(load, { locator }))).status).toBe(403);
});

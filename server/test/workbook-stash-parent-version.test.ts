import { beforeAll, expect, test } from "bun:test";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

beforeAll(loadServices);

test("loading a stash reports whether its saved workbook moved on", async () => {
	const alice = await newUser("stash-version");
	const insight = "/hubble-server/api/insight";
	const parentRid = `ri.compass.main.folder.stash-${crypto.randomUUID()}`;
	const at = new Date().toISOString();
	resources.push({ rid: parentRid, name: parentRid, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: alice.id, createdAt: at, updatedAt: at });
	const { workbookRid } = await (await call(alice, "POST", `${insight}/workbook/create`, {
		name: `stash-${crypto.randomUUID()}`,
		parentRid,
		workbook: { analysisTabs: [] },
	})).json();
	const save = async (saved?: object) =>
		(await (await call(alice, "POST", `${insight}/workbook-stash/save`, { tabs: [{ n: 1 }], metadata: {}, context: { branch: { type: "default" }, saved } })).json()).locator;
	const status = async (locator: string) =>
		(await (await call(alice, "POST", `${insight}/workbook-stash/load`, { locator, callerBranch: { type: "default" } })).json()).parentWorkbookVersionStatus;
	const locator = await save({ savedWorkbookRid: workbookRid, parentWorkbookVersion: 0 });
	expect(await status(locator)).toBe("UP_TO_DATE");
	const updated = await call(alice, "POST", `${insight}/workbook/${workbookRid}/update`, { workbookTabUpdates: [], parentWorkbookVersion: 0, newWorkbookVersion: 1 });
	expect(updated.status).toBe(200);
	expect(await status(locator)).toBe("STALE");
	resources.splice(resources.findIndex((resource) => resource.rid === workbookRid), 1);
	expect(await status(locator)).toBe("MISSING");
	expect(await status(await save())).toBeUndefined();
});

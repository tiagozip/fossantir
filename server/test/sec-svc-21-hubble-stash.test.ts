import { beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const base = "/hubble-server/api/insight/workbook-stash";

beforeAll(loadServices);

test("another user cannot load, enumerate, overwrite, hide or drop a workbook stash", async () => {
	const alice = await newUser("sec21-alice");
	const mallory = await newUser("sec21-mallory");
	const workbookRid = `ri.hubble.main.workbook.${crypto.randomUUID()}`;
	const saved = await call(alice, "POST", `${base}/save`, {
		tabs: [{ secret: "alice private analysis" }],
		context: { branch: "master", saved: { savedWorkbookRid: workbookRid } },
		metadata: { workbookRid },
	});
	expect(saved.status).toBe(200);
	const { locator } = await saved.json();

	const listing = await (await call(mallory, "POST", `${base}/recents`, {})).json();
	expect(listing.stashes.some((entry: { locator: string }) => entry.locator === locator)).toBe(false);
	const grouped = await (await call(mallory, "POST", `${base}/recents/by-workbook`, { workbookRids: [workbookRid] })).json();
	expect(grouped[workbookRid]).toEqual([]);

	const stolen = await call(mallory, "POST", `${base}/load`, { locator });
	expect(stolen.status).toBe(404);
	expect((await stolen.json()).errorName).toBe("WorkbookStash:WorkbookStashNotFound");

	expect((await call(mallory, "POST", `${base}/update`, { locator, tabs: [{ secret: "overwritten" }] })).status).toBe(404);
	expect((await call(mallory, "POST", `${base}/update-visibility`, { locator, visibility: "hidden" })).status).toBe(404);
	await call(mallory, "POST", `${base}/recents/by-workbook/drop`, { workbookRids: [workbookRid] });
	await call(mallory, "POST", `${base}/recents/draft/drop`, {});

	const owner = await call(alice, "POST", `${base}/load`, { locator });
	expect(owner.status).toBe(200);
	const body = await owner.json();
	expect(body.tabs).toEqual([{ secret: "alice private analysis" }]);
	expect(body.isCreator).toBe(true);
	const mine = await (await call(alice, "POST", `${base}/recents/by-workbook`, { workbookRids: [workbookRid] })).json();
	expect(mine[workbookRid].map((entry: { locator: string }) => entry.locator)).toEqual([locator]);
});

test("a user still reads, updates and drops their own stashes", async () => {
	const alice = await newUser("sec21-alice");
	const { locator } = await (
		await call(alice, "POST", `${base}/save`, { tabs: [{ n: 1 }], context: { branch: "master" }, metadata: {} })
	).json();
	expect((await call(alice, "POST", `${base}/update`, { locator, tabs: [{ n: 2 }] })).status).toBe(200);
	expect((await (await call(alice, "POST", `${base}/load`, { locator })).json()).tabs).toEqual([{ n: 2 }]);
	const draft = await (await call(alice, "POST", `${base}/recents/draft`, {})).json();
	expect(draft.locator).toBe(locator);
	expect((await call(alice, "POST", `${base}/update-visibility`, { locator, visibility: "hidden" })).status).toBe(200);
	expect((await (await call(alice, "POST", `${base}/recents/draft`, {})).json())).toBe(null);
	expect((await call(alice, "POST", `${base}/recents/draft/drop`, { locator })).status).toBe(200);
	expect((await call(alice, "POST", `${base}/load`, { locator })).status).toBe(404);
});

import { beforeAll, expect, test } from "bun:test";
import type { CurrentUser } from "../lib/current-user";
import { requestAs, twoTenants } from "./helpers/two-tenants";
import { claim, unclaim } from "../lib/access";
import { resources } from "../lib/store";

const api = "/data-health/api";
let owner: CurrentUser;
let outsider: CurrentUser;

beforeAll(async () => {
	({ owner, outsider } = await twoTenants());
});

const place = (type: string, parent: string | null) => {
	const rid =
		type === "dataset"
			? `ri.foundry.main.dataset.${crypto.randomUUID()}`
			: `ri.compass.main.folder.${crypto.randomUUID()}`;
	claim(rid, type, owner, parent ?? undefined);
	const at = new Date().toISOString();
	resources.push({ rid, name: rid, type, parent, createdBy: owner.id, createdAt: at, updatedAt: at });
	return rid;
};

const checkOn = async (datasetRid: string, checkName: string) => {
	const created = await requestAs(owner, "POST", `${api}/checks/v2`, {
		checkName,
		participants: [{ datasetRid, branchId: "master", columnNames: [] }],
	});
	expect(created.status).toBe(200);
	return { checkRid: created.body as string };
};

test("overview reports are keyed by check, scoped to the project and hidden from other tenants", async () => {
	const checkName = `scope-${crypto.randomUUID()}`;
	const project = place("compass-project", null);
	const folder = place("compass-folder", project);
	const inside = await checkOn(place("dataset", folder), checkName);
	const outside = await checkOn(
		place("dataset", place("compass-project", null)),
		checkName,
	);
	const filter = (user: CurrentUser, path: string, extra: object = {}) =>
		requestAs(user, "POST", `${api}/overview/v3/${path}`, {
			filter: { checkNames: [checkName], ...extra },
		});

	const all = await filter(owner, "filter");
	expect(Object.keys(all.body.reports).sort()).toEqual(
		[inside.checkRid, outside.checkRid].sort(),
	);
	expect(all.body.reports[inside.checkRid].check.checkRid).toBe(
		inside.checkRid,
	);
	const pages = [
		await filter(owner, "filter?pageSize=1"),
		await filter(owner, "filter?pageSize=1&pageToken=1"),
	];
	expect(
		Object.keys({ ...pages[0].body.reports, ...pages[1].body.reports }),
	).toHaveLength(2);

	const scoped = await filter(owner, "filter", {
		compassAncestorRids: [project],
	});
	expect(Object.keys(scoped.body.reports)).toEqual([inside.checkRid]);
	const sorted = await filter(owner, "filter/sorted", {
		compassAncestorRids: [project],
	});
	expect(
		sorted.body.reports.map(
			(report: { check: { checkRid: string } }) => report.check.checkRid,
		),
	).toEqual([inside.checkRid]);

	for (const checkRid of [inside.checkRid, outside.checkRid]) unclaim(checkRid);
	expect((await filter(outsider, "filter")).body.reports).toEqual({});
	expect((await filter(outsider, "filter/sorted")).body.reports).toEqual([]);
	const byRid = await requestAs(outsider, "POST", `${api}/overview/v3/rids`, [
		inside.checkRid,
	]);
	expect(byRid.body).toEqual({});
});

import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin,
});
let alice: CurrentUser;
let bob: CurrentUser;
let mallory: CurrentUser;
let outsider: CurrentUser;
const series = `sec-series-${suffix}`;

const call = (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => {
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});
};

beforeAll(async () => {
	await loadServices();
	const a = await createUser({ username: `ts-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `ts-bob-${suffix}`, isAdmin: false });
	const m = await createUser({ username: `ts-mallory-${suffix}`, isAdmin: false });
	const o = await createUser({ username: `ts-outsider-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	mallory = as(m);
	outsider = as(o);
	setOrganizationMembers(createOrganization(`ts-a-${suffix}`).rid, [a.id, b.id]);
	setOrganizationMembers(createOrganization(`ts-m-${suffix}`).rid, [m.id]);
});

test("series and points are fenced to the owner's organization", async () => {
	const base = "/time-series-catalog/api/points/v1";
	const put = await call(alice, "POST", `${base}/put/${series}`, [{ t: 1, v: 10 }, { t: 2, v: 20 }]);
	expect(put.status).toBe(200);

	expect((await call(bob, "GET", `${base}/query/${series}`)).status).toBe(200);
	expect((await (await call(bob, "GET", `${base}/last/${series}`)).json()).point.v).toBe(20);

	for (const path of ["query", "first", "last"]) {
		const response = await call(mallory, "GET", `${base}/${path}/${series}`);
		expect(response.status).toBe(404);
	}
	expect((await call(mallory, "GET", `${base}/downsample/${series}?from=0&to=10&bucketMs=5`)).status).toBe(404);
	expect((await call(mallory, "POST", `${base}/put/${series}`, [{ t: 2, v: 999 }])).status).toBe(404);
	expect((await call(mallory, "DELETE", `${base}/delete/${series}`)).status).toBe(404);
	const after = await (await call(alice, "GET", `${base}/query/${series}`)).json();
	expect(after.points).toEqual([{ t: 1, v: 10 }, { t: 2, v: 20 }]);

	const catalog = "/time-series-catalog/api/series/v1";
	expect((await call(mallory, "GET", `${catalog}/${series}`)).status).toBe(404);
	const batch = await (await call(mallory, "POST", `${catalog}/batch-find`, { seriesIds: [series] })).json();
	expect(batch.results[series]).toBeUndefined();
	const found = await (await call(mallory, "POST", `${catalog}/search`, { searchText: series })).json();
	expect(found.results).toEqual([]);
	const mine = await (await call(alice, "POST", `${catalog}/search`, { searchText: series })).json();
	expect(mine.results).toHaveLength(1);
	const hijack = await call(mallory, "POST", `${catalog}/derived`, { seriesIdentifier: series, name: "hijacked", node: { type: "raw" } });
	expect(hijack.status).toBe(404);
	const stored = await (await call(bob, "GET", `${catalog}/${series}`)).json();
	expect(stored.name).toBe(series);
	expect(stored.createdBy).toBe(alice.id);
});

test("a series first written by someone with no organization stays shared", async () => {
	const open = `sec-open-${suffix}`;
	const base = "/time-series-catalog/api/points/v1";
	expect((await call(outsider, "POST", `${base}/put/${open}`, [{ t: 1, v: 1 }])).status).toBe(200);
	expect((await call(mallory, "GET", `${base}/query/${open}`)).status).toBe(200);
});

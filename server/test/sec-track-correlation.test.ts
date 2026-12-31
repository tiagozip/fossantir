import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, resources } from "../lib/store";
import { appendRecords } from "../lib/streams";
import catalog from "../services/foundry-stream-catalog";
import tracks from "../services/track-correlation";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

let alice: CurrentUser;
let mallory: CurrentUser;
const datasetRid = `ri.foundry.main.dataset.tc-${suffix}`;
let viewRid: string;

const run = <T>(user: CurrentUser, fn: () => Promise<T>) => userContext.run(user, fn);

const call = (_service: unknown, prefix: string, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return dispatch(req, url, url.pathname);
};

const tc = (method: string, path: string, data?: unknown) => call(tracks, "/track-correlation/api", method, path, data);

beforeAll(async () => {
	await loadServices();
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `tc-alice-${suffix}`, isAdmin: false });
	const m = await createUser({ username: `tc-mallory-${suffix}`, isAdmin: false });
	alice = as(a);
	mallory = as(m);
	const orgA = createOrganization(`tc-org-a-${suffix}`);
	const orgB = createOrganization(`tc-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id]);
	setOrganizationMembers(orgB.rid, [m.id]);
	const stamp = new Date().toISOString();
	resources.push({ rid: datasetRid, name: "alice track feed", type: "dataset", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: stamp, updatedAt: stamp });
	branches.push({ id: "master", rid: `ri.foundry.main.branch.tc-${suffix}`, datasetRid, parentBranchId: null, createdAt: stamp });
	const created = await run(alice, async () =>
		(await call(catalog, "/stream-catalog/api", "POST", "/catalog/streams3", { datasetRid }))?.json(),
	);
	viewRid = created.viewRid;
	appendRecords(viewRid, 0, [{ lat: 10, lon: 10, ts: stamp }]);
});

afterAll(() => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a user outside the dataset's org cannot read its stream through a correlator", async () => {
	const response = await run(mallory, async () =>
		tc("POST", "/correlators", { streamViewRid: viewRid, latField: "lat", lonField: "lon", timeField: "ts" }),
	);
	expect(response?.status).not.toBe(200);
	expect([403, 404]).toContain(response?.status);
});

test("the dataset owner can still build a correlator over its stream", async () => {
	const response = await run(alice, async () =>
		tc("POST", "/correlators", { streamViewRid: viewRid, latField: "lat", lonField: "lon", timeField: "ts" }),
	);
	expect(response?.status).toBe(200);
	const described = await response!.json();
	expect(described.observationCount).toBe(1);
});

test("other users cannot list, read, feed or delete someone's correlator", async () => {
	const created = await run(alice, async () => (await tc("POST", "/correlators", { name: "private" }))!.json());
	const listed = await run(mallory, async () => (await tc("GET", "/correlators"))!.json());
	expect(listed.data.some((c: { rid: string }) => c.rid === created.rid)).toBe(false);
	for (const [method, path, data] of [
		["GET", `/correlators/${created.rid}`],
		["GET", `/correlators/${created.rid}/tracks`],
		["POST", `/correlators/${created.rid}/observations`, { observations: [] }],
		["DELETE", `/correlators/${created.rid}`],
	] as const)
		expect((await run(mallory, async () => tc(method, path, data)))?.status).toBe(404);
	expect((await run(alice, async () => tc("GET", `/correlators/${created.rid}`)))?.status).toBe(200);
});

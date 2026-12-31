import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, path: string, data: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};

beforeAll(async () => {
	alice = as(await createUser({ username: `ur-alice-${suffix}`, isAdmin: false }));
	bob = as(await createUser({ username: `ur-bob-${suffix}`, isAdmin: false }));
	await loadServices();
});

afterAll(() => undefined);

const base = "/ai-fde/api/unit-test-run";
const secret = `secret-transform-${suffix}`;

const request = {
	type: "pipelineUnitTest",
	pipelineUnitTest: {
		tests: [{ id: "t1", inputs: {} }],
		pipeline: { transforms: [{ id: secret }] },
	},
};

test("another user cannot read or cancel someone else's unit test run", async () => {
	const created = await call(alice, `${base}/request`, request);
	expect(created.status).toBe(200);
	const jobId = (await created.json()).result.success.jobId as string;

	const stolen = await call(bob, `${base}/result`, { jobId });
	expect(stolen.status).toBe(404);
	expect(await stolen.text()).not.toContain(secret);

	const cancelled = await call(bob, `${base}/cancel`, { jobId });
	expect(cancelled.status).toBe(404);

	const own = await call(alice, `${base}/result`, { jobId });
	expect(own.status).toBe(200);
	expect(await own.text()).toContain("success");

	const ownCancel = await call(alice, `${base}/cancel`, { jobId });
	expect(ownCancel.status).toBe(200);
	const afterCancel = await call(alice, `${base}/result`, { jobId });
	expect(await afterCancel.text()).toContain("Canceled");
});

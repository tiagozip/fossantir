import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { claim, createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`http://localhost${path.startsWith("/models/api/") ? path : `/models/api/checkpoints${path}`}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(input) }), url, url.pathname);
	expect(response).toBeDefined();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: await response.json() };
};

test("registered training checkpoints are scoped, ordered and paginated", async () => {
	const run = crypto.randomUUID();
	const jobRid = `ri.build2.main.job.${run}`;
	const experimentRid = `ri.models.main.experiment.${run}`;
	const first = (await call("/models/api/checkpoints", "POST", { jobRid, experimentRid, step: 1, artifacts: ["first"] })).body;
	expect(first).toMatchObject({ jobRid, experimentRid, step: 1, artifacts: ["first"] });
	expect(first.checkpointRid).toStartWith("ri.models.main.checkpoint.");
	expect(first.rid).toBe(first.checkpointRid);
	const second = (await call("", "POST", { jobRid, experimentRid, step: 2, artifacts: ["second"] })).body;
	const other = (await call("", "POST", { jobRid: `other-${run}`, step: 3 })).body;
	expect(first.checkpointRid).not.toBe(second.checkpointRid);
	expect(
		(await call(`/models/api/checkpoints/${first.checkpointRid}`)).body,
	).toMatchObject({
		checkpointRid: first.checkpointRid,
		jobRid,
		experimentRid,
		step: 1,
	});
	expect((await call(`?jobRid=${jobRid}&pageSize=1`)).body).toEqual({ checkpoints: [second], nextPageToken: "1" });
	expect((await call(`?jobRid=${jobRid}&pageSize=1&pageToken=1`)).body).toEqual({ checkpoints: [first], nextPageToken: null });
	expect(
		(await call(`?experimentRid=${experimentRid}`)).body.checkpoints.map(
			(item: { checkpointRid: string }) => item.checkpointRid,
		),
	).toEqual([second.checkpointRid, first.checkpointRid]);
	expect((await call(`?jobRid=${other.jobRid}`)).body.checkpoints).toEqual([other]);
	expect((await call("/not-here")).status).toBe(404);
	expect((await call("", "POST", { step: 5 })).status).toBe(400);
	expect(
		(
			await kvGet<Array<{ checkpointRid: string }>>(
				"models-checkpoints",
				"records",
			)
		)?.some((item) => item.checkpointRid === first.checkpointRid),
	).toBe(true);
});

test("checkpoints follow the access of their experiment and creator", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const member = await createUser({ username: `ckpt-a-${suffix}`, isAdmin: false });
	const outsider = await createUser({ username: `ckpt-b-${suffix}`, isAdmin: false });
	setOrganizationMembers(createOrganization(`ckpt-a-${suffix}`).rid, [member.id]);
	setOrganizationMembers(createOrganization(`ckpt-b-${suffix}`).rid, [outsider.id]);
	const asUser = <T>(user: { id: string; username: string }, run: () => Promise<T>) =>
		userContext.run({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false }, run);
	const experimentRid = `ri.models.main.experiment.${crypto.randomUUID()}`;
	const jobRid = `job-${suffix}`;
	claim(experimentRid, "experiment", member);
	const scoped = (await call("", "POST", { experimentRid, jobRid })).body;
	const own = (await asUser(member, () => call("", "POST", { jobRid }))).body;
	expect((await asUser(member, () => call(`?jobRid=${jobRid}`))).body.checkpoints).toEqual([own, scoped]);
	expect((await asUser(member, () => call(`/${scoped.checkpointRid}`))).body).toEqual(scoped);
	expect((await asUser(outsider, () => call(`?jobRid=${jobRid}`))).body.checkpoints).toEqual([]);
	for (const { checkpointRid } of [scoped, own])
		expect((await asUser(outsider, () => call(`/${checkpointRid}`))).status).toBe(404);
	expect((await asUser(outsider, () => call("", "POST", { experimentRid }))).status).toBe(404);
});

test("concurrent registrations are all kept", async () => {
	const jobRid = `job-${crypto.randomUUID()}`;
	const created = await Promise.all(Array.from({ length: 8 }, (_, step) => call("", "POST", { jobRid, step })));
	const { checkpoints } = (await call(`?jobRid=${jobRid}`)).body;
	expect(checkpoints.map((item: { checkpointRid: string }) => item.checkpointRid).sort()).toEqual(created.map(({ body }) => body.checkpointRid).sort());
});

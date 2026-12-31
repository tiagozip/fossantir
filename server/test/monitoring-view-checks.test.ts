import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { byRid } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/data-health/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("view membership persists and removing a member does not delete the check", async () => {
	const { monitoringViewRid: rid } = await call("POST", "/monitoring/v2/enrollment-level-views", { name: "Check membership" });
	const { monitoringViewRid: otherRid } = await call("POST", "/monitoring/v2/enrollment-level-views", { name: "Independent membership" });
	const [check, anotherCheck] = await call("GET", "/checks/v2/ri.foundry.main.dataset.flights/master");
	expect(anotherCheck.checkRid).not.toBe(check.checkRid);
	const checkRid = check.checkRid as string;
	const storedChecks = async () => {
		const state = await kvGet<{ views: { rid: string; checks: string[] }[] }>("data-health", "state");
		return state?.views.find((view) => view.rid === rid)?.checks;
	};
	try {
		await call("POST", `/monitoring/checks/${rid}/add`, [checkRid, checkRid, "unknown"]);
		expect(await storedChecks()).toEqual([checkRid]);
		expect((await call("GET", `/monitoring/views/${rid}`)).monitoringView.checkRids).toEqual([checkRid]);
		await call("POST", `/monitoring/checks/${rid}/remove`, ["unknown"]);
		expect(await storedChecks()).toEqual([checkRid]);
		await call("POST", `/monitoring/checks/${rid}/add`, []);
		expect(await storedChecks()).toEqual([checkRid]);
		expect((await call("GET", `/monitoring/views/${otherRid}`)).monitoringView.checkRids).toEqual([]);
		await call("POST", `/monitoring/checks/${otherRid}/add`, [checkRid]);
		await call("POST", `/monitoring/checks/${rid}/add`, [anotherCheck.checkRid]);
		expect(await storedChecks()).toEqual([checkRid, anotherCheck.checkRid]);
		await call("POST", `/monitoring/checks/${rid}/remove`, [checkRid]);
		expect(await storedChecks()).toEqual([anotherCheck.checkRid]);
		await call("POST", `/monitoring/checks/${rid}/remove`, [anotherCheck.checkRid]);
		expect((await call("GET", `/monitoring/views/${otherRid}`)).monitoringView.checkRids).toEqual([checkRid]);
		expect((await call("GET", `/monitoring/views/${rid}`)).monitoringView.checkRids).toEqual([]);
		expect(await storedChecks()).toEqual([]);
		await call("POST", `/monitoring/checks/${rid}/remove`, [checkRid]);
		expect(await storedChecks()).toEqual([]);
		await call("POST", `/monitoring/checks/${rid}/add`, [checkRid]);
		expect(await storedChecks()).toEqual([checkRid]);
		expect((await call("GET", `/checks/v2/${checkRid}`)).datasetRid).toBe(check.datasetRid);
		await call("POST", `/monitoring/checks/${rid}/add`, [anotherCheck.checkRid]);
		await call("POST", `/monitoring/checks/${rid}/remove`, [checkRid, anotherCheck.checkRid, checkRid]);
		expect(await storedChecks()).toEqual([]);
		expect((await call("GET", `/monitoring/views/${otherRid}`)).monitoringView.checkRids).toEqual([checkRid]);
		expect((await call("GET", `/checks/v2/${anotherCheck.checkRid}`)).datasetRid).toBe(anotherCheck.datasetRid);
	} finally {
		await call("DELETE", `/monitoring/v2/enrollment-level-views/${rid}`);
		await call("DELETE", `/monitoring/v2/enrollment-level-views/${otherRid}`);
	}
});

test("a check on a dataset the caller cannot read is not attached", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const [member, outsider] = (await Promise.all([createUser({ username: `checks-in-${suffix}` }), createUser({ username: `checks-out-${suffix}` })])).map(
		(user) => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false }),
	);
	const { monitoringViewRid: rid } = await call("POST", "/monitoring/v2/enrollment-level-views", { name: "Restricted membership" });
	const [check] = await call("GET", "/checks/v2/ri.foundry.main.dataset.flights/master");
	const dataset = byRid(check.datasetRid) as { organization?: string };
	const previous = dataset.organization;
	const orgRid = `ri.multipass..organization.checks-${suffix}`;
	createOrganization("restricted checks org", orgRid);
	setOrganizationMembers(orgRid, [member.id]);
	dataset.organization = orgRid;
	const checksOf = async () => (await kvGet<{ views: { rid: string; checks: string[] }[] }>("data-health", "state"))?.views.find((view) => view.rid === rid)?.checks;
	try {
		await userContext.run(outsider, () => call("POST", `/monitoring/checks/${rid}/add`, [check.checkRid]));
		expect(await checksOf()).toEqual([]);
		await userContext.run(member, () => call("POST", `/monitoring/checks/${rid}/add`, [check.checkRid]));
		expect(await checksOf()).toEqual([check.checkRid]);
	} finally {
		dataset.organization = previous;
		await call("DELETE", `/monitoring/v2/enrollment-level-views/${rid}`);
	}
});

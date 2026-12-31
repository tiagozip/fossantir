import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let owner: CurrentUser;
let outsider: CurrentUser;

const member = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/issues/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

const open = async (title: string) => (await call(owner, "POST", "/issues", { title })).data.issue;

beforeAll(async () => {
	await loadServices();
	owner = await member("iss-owner");
	outsider = await member("iss-outsider");
});

test("batchUpdateIssues applies the requests the issue list sends", async () => {
	const first = await open("first");
	const second = await open("second");
	const updateIssuesRequests = [first, second].map(({ rid, latestRecordId }) => ({ issueRid: rid, updateIssueRequest: { status: "CLOSED", latestRecordId } }));

	expect((await call(outsider, "PUT", "/batch/issues", { updateIssuesRequests })).data.updatedIssueRecords).toEqual([]);
	expect((await call(owner, "GET", `/issues/${first.rid}`)).data.status).toBe("OPEN");

	const { data } = await call(owner, "PUT", "/batch/issues", { updateIssuesRequests });
	expect(data.updatedIssueRecords.map((entry: { issueRid: string }) => entry.issueRid)).toEqual([first.rid, second.rid]);
	expect(data.updatedIssueRecords[0].updatedIssueRecords.records[0]).toMatchObject({ type: "STATUS_CHANGED", issueRid: first.rid });
	for (const { rid } of [first, second]) expect((await call(owner, "GET", `/issues/${rid}`)).data.status).toBe("CLOSED");
});

test("updating an issue cannot rewrite who reported it or its history", async () => {
	const issue = await open("mine");
	await call(owner, "PUT", `/issues/${issue.rid}`, { title: "renamed", reporterId: outsider.id, attribution: { time: "1999", userId: outsider.id }, created: { time: "1999", user: outsider.id }, latestRecordId: 0 });
	const after = (await call(owner, "GET", `/issues/${issue.rid}`)).data;
	expect(after.title).toBe("renamed");
	expect(after).toMatchObject({ reporterId: issue.reporterId, attribution: issue.attribution, created: issue.created });
	expect((await call(outsider, "GET", `/issues/${issue.rid}`)).status).toBe(404);
});

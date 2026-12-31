import { expect, test } from "bun:test";
import { pg } from "../db";
import { currentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import service from "../services/guardian-pull-requests";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error("unhandled request");
	return response;
};

test("pull request authorization records caller and current commit, rejects stale commits", async () => {
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const pullRequestRid = `ri.stemma.main.pull-request.${crypto.randomUUID()}`;
	const commit = "a".repeat(40);
	const now = new Date().toISOString();
	resources.push({ rid: repositoryRid, name: "Guardian", type: "code-repository", parent: null, createdBy: currentUser().id, createdAt: now, updatedAt: now });
	await pg`insert into stemma_pull_requests (rid, base_repository_rid, base_branch_name, head_repository_rid, head_commitish, title, description, status, created_by) values (${pullRequestRid}, ${repositoryRid}, 'master', ${repositoryRid}, ${commit}, 'Test', '', 'OPEN', ${currentUser().id})`;
	const permission = await call("GET", `/pull-request/${repositoryRid}/has-authorize-permission`);
	expect(permission.status).toBe(200);
	expect(await permission.json()).toBe(true);
	const absent = await call("GET", `/pull-request/${repositoryRid}/${pullRequestRid}/authorization-status`);
	expect(await absent.json()).toBeNull();
	const stale = await call("POST", `/pull-request/${repositoryRid}/${pullRequestRid}/authorize`, { commit: "b".repeat(40) });
	expect(stale.status).toBe(409);
	const authorized = await call("POST", `/pull-request/${repositoryRid}/${pullRequestRid}/authorize`, { commit });
	expect(authorized.status).toBe(200);
	const status = await call("GET", `/pull-request/${repositoryRid}/${pullRequestRid}/authorization-status`);
	expect(status.status).toBe(200);
	expect(await status.json()).toMatchObject({ commit, userId: currentUser().id });
	const missing = await call("GET", "/pull-request/missing/has-authorize-permission");
	expect(await missing.json()).toBe(false);
});

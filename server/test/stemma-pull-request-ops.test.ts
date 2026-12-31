import { expect, test } from "bun:test";
import { buildCommit, createBranch, filesAt, resolve, storeCommits } from "../lib/code-repo";
import { migrate, pg } from "../db";
import { changeMembers, createGroup, createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import type { Ctx } from "../router";
import branchPolicy from "../services/branch-policy";
import svc from "../services/stemma-pull-request";
import { buildsForRef, settled } from "../services/jemma";

const repo = `ri.stemma.main.repository.${crypto.randomUUID()}`;
const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/stemma-pull-request/api${path}`);
	const response = await svc.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => payload ?? {} } satisfies Ctx);
	expect(response?.status).toBe(200);
	return (response as Response).json();
};

const setup = async (branch: string) => {
	const base = resolve(repo, "main");
	const commit = buildCommit(base ? [base] : [], branch, new Map([["data.txt", branch]]));
	await storeCommits(repo, [commit]);
	if (!base) await createBranch(repo, "main", commit.hash);
	await createBranch(repo, branch, commit.hash);
	return { baseRepositoryRid: repo, baseBranchName: "main", headRepositoryRid: repo, headCommitish: `refs/heads/${branch}`, title: branch, description: "description" };
};

test("pull request reviews records batch reads and merges reflect persisted state", async () => {
	await migrate();
	const request = await setup("feature");
	const { pullRequest: first } = await call("PUT", "/pulls", request);
	const { pullRequest: same } = await call("PUT", "/pulls", request);
	expect(same.rid).toBe(first.rid);
	const rid = first.rid;
	const filtered = await call("POST", "/pulls/v2?pageSize=1&pageOffset=0", { baseRepositoryRid: repo, status: "OPEN", search: "feature" });
	expect(filtered.values.map((pr: { rid: string }) => pr.rid)).toEqual([rid]);
	expect((await call("POST", "/pulls/v2", { baseRepositoryRid: repo, status: "MERGED" })).values).toEqual([]);
	expect((await call("POST", "/pulls/v2?pageOffset=1", { baseRepositoryRid: repo })).values).toEqual([]);
	const record = await call("GET", `/pulls/${rid}/record`);
	expect(record.status).toBe("OPEN");
	expect((await call("GET", `/pulls/${rid}/approval`)).status).toBe("PENDING");
	const reviewed = await call("PUT", `/pulls/${rid}/review`, { reviewStatus: "REJECTED", fileReviewStatus: { "data.txt": "REJECTED" } });
	expect(reviewed.reviews[0].fileReviewStatus["data.txt"]).toBe("REJECTED");
	expect((await call("GET", `/pulls/${rid}/merge/info`)).mergeable).toBe(false);
	expect((await call("GET", `/pulls/${rid}/v2-approval`)).v2.status).toBe("REJECTED");
	expect((await call("PUT", "/pulls/v2/approved-by-eligible-merger/batch", [rid]))[rid]).toBe(false);
	await call("PUT", "/pulls/review/batch", [{ pullRequestRid: rid, reviewStatus: "APPROVED" }]);
	expect((await call("GET", `/pulls/${rid}/v2-approval`)).v2.approved).toBe(true);
	expect((await call("PUT", "/pulls/v2/approved-by-eligible-merger/batch", [rid]))[rid]).toBe(true);
	const changed = await call("PUT", "/pulls/update/batch", [{ pullRequestRid: rid, title: "updated" }]);
	expect(changed[0].title).toBe("updated");
	expect((await call("POST", "/pulls/batch", [rid]))[rid].title).toBe("updated");
	const branchPrs = await call("POST", "/pulls/branch/pull-requests/batch", { repositoryRid: repo, branches: ["feature", "absent"], count: 1, status: "OPEN" });
	expect(branchPrs.feature[0].rid).toBe(rid);
	expect(branchPrs.absent).toEqual([]);
	const retriggered = await call("POST", `/pulls/${rid}/retrigger-checks`);
	expect(retriggered.checkBuildRid).toStartWith("ri.jemma.main.build.");
	await settled(retriggered.checkBuildRid);
	expect(buildsForRef(repo, "refs/heads/feature")[0].status).toBe("SUCCESS");
	const all = await call("GET", `/pulls/${rid}/record/all`);
	expect(all.length).toBeGreaterThan(3);
	expect(await call("GET", `/pulls/${rid}/record?versionId=${record.versionId}`)).toEqual(record);
	expect((await call("POST", "/pulls/branch/pull-requests/batch", { repositoryRid: `${repo}-other`, branches: ["feature"], status: "OPEN" })).feature).toEqual([]);
	const merged = await call("POST", `/pulls/${rid}/merge`);
	expect(merged.status).toBe("MERGED");
	expect((await call("GET", `/pulls/${rid}/merge/info`)).mergeable).toBe(false);
	expect((await call("POST", "/pulls/batch", [rid]))[rid].status).toBe("MERGED");
	expect((await call("GET", `/pulls/${rid}/record`)).status).toBe("MERGED");
	expect(await call("GET", `/pulls/${rid}/record?versionId=${record.versionId}`)).toEqual(record);
	const secondRequest = await setup("next-feature");
	const { pullRequest: second } = await call("PUT", "/pulls", secondRequest);
	const batch = await call("POST", "/pulls/v2/merge/batch", [second.rid]);
	expect(batch[second.rid].status).toBe("MERGED");
	expect(filesAt(repo, "main").get("data.txt")).toBe("next-feature");
	expect((await pg`select status from stemma_pull_requests where rid = ${second.rid}`)[0].status).toBe("MERGED");
});

test("the v1 approval result evaluates the stored branch policy", async () => {
	await migrate();
	const suffix = crypto.randomUUID().slice(0, 8);
	const member = async (name: string): Promise<CurrentUser> => {
		const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
		return { id, username, displayName: username, email: "", isAdmin: false };
	};
	const [author, reviewer, lead] = [await member("author"), await member("reviewer"), await member("lead")];
	const group = await createGroup(`reviewers-${suffix}`);
	await changeMembers(group.id, [author.id, reviewer.id], []);
	const request = await setup(`policy-${suffix}`);
	const { rid } = await userContext.run(author, () => call("POST", "/pulls", request));
	const approval = () => call("GET", `/pulls/${rid}/approval`);
	const setPolicy = async (rule: unknown) => {
		const url = new URL(`http://localhost/stemma-pull-request/api/policy/${repo}/main`);
		const policy = { type: "v1", v1: { approval: { rule }, disapproval: { rule: { type: "alwaysFalse", alwaysFalse: {} } } } };
		const response = await branchPolicy.handle({ method: "PUT", path: url.pathname, url, req: new Request(url, { method: "PUT" }), body: async () => policy });
		expect(response?.status).toBe(204);
	};
	const review = (user: CurrentUser, reviewStatus: string) => userContext.run(user, () => call("PUT", `/pulls/${rid}/review`, { reviewStatus }));

	expect(await approval()).toMatchObject({ result: null, groupToContainingUsers: {} });

	const fromGroup = { rule: { type: "group", group: { ids: [group.id] } } };
	const fromLead = { rule: { type: "user", user: { ids: [lead.id] } } };
	const notAuthor = { rule: { type: "notAuthor", notAuthor: {} } };
	await setPolicy({ type: "and", and: { rules: [notAuthor, { rule: { type: "or", or: { rules: [fromGroup, fromLead] } } }] } });
	await review(author, "APPROVED");
	const own = await approval();
	expect(own.groupToContainingUsers).toEqual({ [group.id]: [author.id] });
	expect(own.result.satisfied).toBe(false);

	await review(reviewer, "APPROVED");
	const approved = await approval();
	expect(approved.groupToContainingUsers[group.id].sort()).toEqual([author.id, reviewer.id].sort());
	expect(approved.result).toEqual({
		satisfied: true,
		rule: {
			type: "and",
			and: {
				rules: [
					{ ...notAuthor, satisfied: true },
					{ satisfied: true, rule: { type: "or", or: { rules: [{ ...fromGroup, satisfied: true }, { ...fromLead, satisfied: false }] } } },
				],
			},
		},
	});

	await setPolicy({ type: "user", user: { ids: [lead.id] } });
	expect((await approval()).result).toEqual({ satisfied: false, rule: { type: "user", user: { ids: [lead.id] } } });
	await review(lead, "APPROVED");
	expect((await approval()).result.satisfied).toBe(true);
	await review(lead, "REJECTED");
	expect((await approval()).result.satisfied).toBe(false);
});

test("a v1 policy blocks a merge until it is satisfied, and the merge info agrees", async () => {
	await migrate();
	const suffix = crypto.randomUUID().slice(0, 8);
	const { id, username } = await createUser({ username: `gate-${suffix}`, isAdmin: false });
	const lead: CurrentUser = { id, username, displayName: username, email: "", isAdmin: false };
	const setPolicy = async (policy: unknown) => {
		const url = new URL(`http://localhost/stemma-pull-request/api/policy/${repo}/main`);
		const response = await branchPolicy.handle({ method: "PUT", path: url.pathname, url, req: new Request(url, { method: "PUT" }), body: async () => policy });
		expect(response?.status).toBe(204);
	};
	await setPolicy({});
	const attempt = async (path: string) => {
		const url = new URL(`http://localhost/stemma-pull-request/api${path}`);
		const response = await svc.handle({ method: "POST", path: url.pathname, url, req: new Request(url, { method: "POST" }), body: async () => ({}) });
		return { status: response?.status, value: await response?.json() };
	};
	const free = await call("POST", "/pulls", await setup(`free-${suffix}`));
	expect(await call("GET", `/pulls/${free.rid}/merge/info`)).toMatchObject({ mergeable: true, mergeableStatus: "MERGEABLE", approvalsStatus: "OK" });
	expect((await attempt(`/pulls/${free.rid}/merge`)).status).toBe(200);

	await setPolicy({ type: "v1", v1: { approval: { rule: { type: "user", user: { ids: [lead.id] } } } } });
	const request = await setup(`gated-${suffix}`);
	const { rid } = await call("POST", "/pulls", { ...request, baseBranchName: "refs/heads/main" });
	const info = (query = "") => call("GET", `/pulls/${rid}/merge/info${query}`);
	expect(await info()).toMatchObject({ mergeable: false, mergeableStatus: "NOT_APPROVED", approvalsStatus: "PENDING" });
	expect(await info("?ignoreApprovalRequirements=true")).toMatchObject({ mergeable: true, mergeableStatus: "MERGEABLE" });
	await call("PUT", `/pulls/${rid}/review`, { reviewStatus: "APPROVED" });
	const refused = await attempt(`/pulls/${rid}/merge`);
	expect(refused.status).toBe(409);
	expect(refused.value).toMatchObject({ errorName: "Default:Conflict", parameters: { mergeableStatus: "NOT_APPROVED" } });
	expect(await call("POST", "/pulls/v2/merge/batch", [rid])).toEqual({});
	expect((await call("GET", `/pulls/${rid}`)).status).toBe("OPEN");

	await userContext.run(lead, () => call("PUT", `/pulls/${rid}/review`, { reviewStatus: "APPROVED" }));
	expect(await info()).toMatchObject({ mergeable: true, mergeableStatus: "MERGEABLE", approvalsStatus: "OK" });
	expect((await attempt(`/pulls/${rid}/merge`)).status).toBe(200);
	await setPolicy({});
});

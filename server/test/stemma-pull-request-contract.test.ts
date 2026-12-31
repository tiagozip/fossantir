import { expect, test } from "bun:test";
import { buildCommit, createBranch, resolve, storeCommits } from "../lib/code-repo";
import { currentUser } from "../lib/current-user";
import { migrate } from "../db";
import svc from "../services/stemma-pull-request";

const repo = `ri.stemma.main.repository.${crypto.randomUUID()}`;

const send = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/stemma-pull-request/api${path}`);
	const response = await svc.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => payload ?? {} });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const read = async (...args: Parameters<typeof send>) => {
	const response = await send(...args);
	expect(response.status).toBe(200);
	return response.json();
};

const setup = async (branch: string) => {
	await migrate();
	const base = resolve(repo, "main");
	const commit = buildCommit(base ? [base] : [], branch, new Map([["data.txt", branch]]));
	await storeCommits(repo, [commit]);
	if (!base) await createBranch(repo, "main", commit.hash);
	await createBranch(repo, branch, commit.hash);
	return { baseRepositoryRid: repo, baseBranchName: "main", headRepositoryRid: repo, headCommitish: `refs/heads/${branch}`, title: branch, description: "description", reviewers: ["reviewer-a"], groupReviewers: ["group-a"], mergeWhenReady: false, deleteAfterMerge: true };
};

test("get or create says whether it created the pull request", async () => {
	const request = await setup("contract-create");
	const first = await read("PUT", "/pulls", request);
	expect(first.wasPullRequestCreated).toBe(true);
	expect(first.pullRequest.title).toBe("contract-create");
	const second = await read("PUT", "/pulls", request);
	expect(second.wasPullRequestCreated).toBe(false);
	expect(second.pullRequest.rid).toBe(first.pullRequest.rid);
});

test("the current record carries what the client sends back when it closes or reopens a pull request", async () => {
	const { rid } = await read("POST", "/pulls", await setup("contract-record"));
	const created = await read("GET", `/pulls/${rid}`);
	expect(created.deleteAfterMerge).toBe(true);
	expect(created.mergeWhenReady).toBe(false);
	expect(created.currentRecord).toMatchObject({ title: "contract-record", groupReviewers: ["group-a"], reviewStatusByReviewers: { "reviewer-a": "NEUTRAL" } });
	await read("PUT", `/pulls/${rid}/review`, { reviewStatus: "APPROVED", fileReviewStatus: {} });
	const reviewed = await read("GET", `/pulls/${rid}`);
	expect(reviewed.currentRecord.reviewStatusByReviewers).toEqual({ "reviewer-a": "NEUTRAL", [currentUser().id]: "APPROVED" });
	expect(Object.keys(reviewed.currentRecord.reviewRecordByReviewers).sort()).toEqual(["reviewer-a", currentUser().id].sort());
	const closed = await read("PUT", `/pulls/${rid}/update`, { title: "contract-record", status: "CLOSED", reviewers: ["reviewer-b"], groupReviewers: [], mergeWhenReady: true, deleteAfterMerge: false });
	expect(closed).toMatchObject({ status: "CLOSED", mergeWhenReady: true, deleteAfterMerge: false });
	expect(Object.keys(closed.currentRecord.reviewStatusByReviewers).sort()).toEqual(["reviewer-b", currentUser().id].sort());
	expect((await read("PUT", `/pulls/${rid}/update`, { title: "contract-record", status: "OPEN" })).mergeWhenReady).toBe(true);
	expect((await read("GET", `/pulls/${rid}/record`)).status).toBe("OPEN");
});

test("a merged pull request cannot be reopened and removes its branch when asked to", async () => {
	const { rid } = await read("POST", "/pulls", await setup("contract-merge"));
	const head = resolve(repo, "contract-merge");
	const base = resolve(repo, "main");
	const open = await read("GET", `/pulls/${rid}`);
	expect(open.currentRecord).toMatchObject({ merged: false, headCommitHash: head, baseCommitHash: base });
	expect(open).toMatchObject({ author: currentUser().username, authorUserId: currentUser().id });
	expect((await read("POST", `/pulls/v2/${rid}/merge`, {})).currentRecord).toMatchObject({ merged: true, headCommitHash: head, baseCommitHash: base });
	expect(resolve(repo, "contract-merge")).toBeUndefined();
	expect((await send("PUT", `/pulls/${rid}/update`, { title: "again", status: "OPEN" })).status).toBe(409);
	expect(await read("PUT", "/pulls/update/batch", [{ pullRequestRid: rid, status: "OPEN" }])).toEqual([]);
	const after = await read("GET", `/pulls/${rid}`);
	expect(after).toMatchObject({ status: "MERGED", title: "contract-merge" });
	expect((await read("PUT", `/pulls/${rid}/update`, { title: "renamed", status: "MERGED" })).status).toBe("MERGED");
});

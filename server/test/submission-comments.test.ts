import { expect, test } from "bun:test";
import { createObjective, createSubmission } from "../lib/objectives";
import { listOrganizations, organizationOf, setOrganizationMembers } from "../lib/access";
import { state } from "../lib/compass-state";
import { userContext } from "../lib/current-user";
import { type Ctx, dispatch, loadServices } from "../router";
import { submissionCommentsService } from "../services/foundryml";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/foundry-ml/api${path}`);
	const response = await submissionCommentsService.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => payload } satisfies Ctx);
	return { status: response?.status, data: await response?.json() };
};

test("submission comments persist and paginate by submission", async () => {
	const objective = createObjective({ name: "Comments test", parentRid: "ri.compass.main.folder.proj-demo" });
	const first = createSubmission(objective.rid, { name: "First", modelRid: "ri.model.test", modelVersionRid: "v1" });
	const second = createSubmission(objective.rid, { name: "Second", modelRid: "ri.model.test", modelVersionRid: "v1" });
	const added = await call("POST", `/objective/${objective.rid}/submission/${first.rid}/comment`, {
		text: "review the accuracy",
		locator: first.rid,
		context: { reviewRid: "ri.foundry-ml.main.review.1" },
	});
	expect(added.status).toBe(200);
	expect(added.data.content.text).toBe("review the accuracy");
	expect(added.data.locator).toBe(first.rid);
	expect(added.data.context).toEqual({ reviewRid: "ri.foundry-ml.main.review.1" });
	const secondComment = await call("POST", `/objective/${objective.rid}/submission/${first.rid}/comment`, { content: { text: "@ada approve", references: [] }, threadId: added.data.id });
	expect(secondComment.data.content.text).toBe("@ada approve");
	expect(secondComment.data.threadId).toBe(added.data.id);
	expect((await call("GET", `/objective/${objective.rid}/submission/${first.rid}/comments?pageOffset=1`)).data.comments.map((comment: { id: string }) => comment.id)).toEqual([secondComment.data.id]);
	expect((await call("GET", `/objective/${objective.rid}/submission/${first.rid}/comments`)).data.comments[0].id).toBe(added.data.id);
	expect((await call("GET", `/objective/${objective.rid}/submission/${first.rid}/comments-v2`)).data.values[0].content.text).toBe("review the accuracy");
	expect((await call("GET", `/objective/${objective.rid}/submission/${first.rid}/comments-v2?nextPageToken=1`)).data.values[0].threadId).toBe(added.data.id);
	expect((await call("GET", `/objective/${objective.rid}/submission/${first.rid}/comments-v2?nextPageToken=1.5`)).status).toBe(400);
	expect((await call("GET", `/objective/${objective.rid}/submission/${first.rid}/comments-v2`)).data.comments[0].context).toEqual({
		reviewRid: "ri.foundry-ml.main.review.1",
	});
	expect((await call("GET", `/objective/${objective.rid}/submission/${first.rid}/comments/count`)).data).toEqual({ locatorCounts: { [first.rid]: 2 } });
	expect((await call("GET", `/objective/${objective.rid}/submission/${second.rid}/comments/count`)).data).toEqual({ locatorCounts: { [second.rid]: 0 } });
	const { kvGet } = await import("../db");
	expect((await kvGet<Record<string, unknown[]>>("comments", "by-resource"))?.[`${objective.rid}:${first.rid}`]).toHaveLength(2);
});

test("submission comments are refused to a user without access to the objective", async () => {
	await loadServices();
	const objective = createObjective({ name: "Private comments", parentRid: "ri.compass.main.folder.proj-demo" });
	const submission = createSubmission(objective.rid, { name: "Private", modelRid: "ri.model.test", modelVersionRid: "v1" });
	state.roleGrants[objective.rid] = [];
	const id = crypto.randomUUID();
	const outsider = { id, username: id, displayName: id, email: `${id}@example.com`, isAdmin: false };
	const owner = listOrganizations().find(({ rid }) => rid === organizationOf(objective.rid));
	const members = owner?.members ?? [];
	if (owner) setOrganizationMembers(owner.rid, [...members, id]);
	const status = (method: string, suffix: string, payload?: unknown) =>
		userContext.run(outsider, async () => {
			const url = new URL(`http://localhost/foundry-ml/api/objective/${objective.rid}/submission/${submission.rid}/${suffix}`);
			const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: payload && JSON.stringify(payload) }), url, url.pathname);
			return response?.status;
		});
	expect(await status("POST", "comment", { content: { text: "hello", references: [] }, locator: submission.rid })).toBe(403);
	for (const suffix of ["comments", "comments-v2", "comments/count"]) expect(await status("GET", suffix)).toBe(403);
	expect((await call("GET", `/objective/${objective.rid}/submission/${submission.rid}/comments/count`)).data).toEqual({ locatorCounts: { [submission.rid]: 0 } });
	if (owner) setOrganizationMembers(owner.rid, members);
	delete state.roleGrants[objective.rid];
});

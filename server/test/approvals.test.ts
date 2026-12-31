import { expect, test } from "bun:test";
import { migrate } from "../db";
import { type CurrentUser, userContext } from "../lib/current-user";
import { explicitNull } from "../lib/gql-synth";
import { me, resources } from "../lib/store";

await migrate();
const { default: approvals } = await import("../services/approvals");

const call = async (
	method: string,
	path: string,
	payload: unknown = {},
	headers: Record<string, string> = {},
) => {
	const url = new URL(`http://localhost/approvals/api${path}`);
	const response = await approvals.handle({
		req: new Request(url, { method, headers }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const reviewer: CurrentUser = {
	id: "00000000-0000-4000-8000-0000000000a2",
	username: "second-admin",
	displayName: "Second Admin",
	email: "second@example.com",
	isAdmin: true,
};
const outsider: CurrentUser = {
	id: "00000000-0000-4000-8000-0000000000b3",
	username: "outsider",
	displayName: "Outsider",
	email: "outsider@example.com",
	isAdmin: false,
};
const as = <T>(user: CurrentUser, run: () => T) => userContext.run(user, run);
const reviewCall = (path: string, payload: unknown, user = reviewer) =>
	as(user, () => call("POST", path, payload));

const status = (filters: string[]) => ({
	type: "status",
	status: { statuses: filters },
});
const title = (value: string) => ({
	type: "title",
	title: { type: "contains", contains: value },
});

test("created tasks appear in search with filters, paging and counts", async () => {
	const tag = crypto.randomUUID().slice(0, 8);
	const reviewerId = reviewer.id;
	const a = await (
		await call("POST", "/task-requests/create", {
			taskType: "compass:request-access-to-resource",
			title: `access ${tag}`,
			reviewers: [reviewerId],
			subtasks: [{ id: "s1", version: "1" }],
			customIndexedData: [{ key: "project", value: "p1" }],
		})
	).json();
	const b = await (
		await call("POST", "/task-requests/create", {
			taskType: "workspace:application-access",
			title: `app ${tag}`,
		})
	).json();
	const draft = await (
		await call("POST", "/task-requests/create", {
			taskType: "workspace:application-access",
			title: `draft ${tag}`,
			draft: true,
		})
	).json();
	expect(a.creator).toBe(me.id);
	expect(a.status).toBe("PENDING_APPROVAL");
	expect(draft.status).toBe("DRAFT");

	const all = await (
		await call("PUT", "/search/task-requests", { filters: [title(tag)] })
	).json();
	expect(all.requests.map((task: any) => task.taskRid).sort()).toEqual(
		[a.taskRid, b.taskRid].sort(),
	);
	expect(all.totalCount).toBe(2);
	expect(all.nextPageToken).toBeNull();

	const typed = await (
		await call("PUT", "/search/task-requests", {
			filters: [
				title(tag),
				{
					type: "taskType",
					taskType: { taskTypes: ["workspace:application-access"] },
				},
			],
		})
	).json();
	expect(typed.requests.map((task: any) => task.taskRid)).toEqual([b.taskRid]);

	const paged = await (
		await call("PUT", "/search/task-requests", {
			filters: [title(tag)],
			pageSizeLimit: 1,
			sort: { order: "ASC", field: "CREATION_TIME" },
		})
	).json();
	expect(paged.requests[0].taskRid).toBe(a.taskRid);
	expect(paged.nextPageToken).toBe("1");
	const second = await (
		await call("PUT", "/search/task-requests", {
			filters: [title(tag)],
			pageSizeLimit: 1,
			pageToken: "1",
			sort: { order: "ASC", field: "CREATION_TIME" },
		})
	).json();
	expect(second.requests[0].taskRid).toBe(b.taskRid);

	const custom = await (
		await call("PUT", "/search/task-requests", {
			filters: [
				{
					type: "customIndexedData",
					customIndexedData: { key: "project", value: "p1" },
				},
			],
		})
	).json();
	expect(custom.requests.map((task: any) => task.taskRid)).toContain(a.taskRid);

	const counts = await (
		await call("PUT", "/search/task-requests/counts", {
			globalFilters: [title(tag)],
			subFilters: {
				all: [],
				myRequests: [{ type: "createdBy", createdBy: { userIds: [me.id] } }],
				reviewRequests: [
					{ type: "reviewers", reviewers: { userIds: [reviewerId] } },
					{ type: "notReviewedBy", notReviewedBy: { userIds: [reviewerId] } },
					status(["PENDING_APPROVAL"]),
				],
			},
		})
	).json();
	expect(counts.subCounts).toEqual({
		all: 2,
		myRequests: 2,
		reviewRequests: 1,
	});

	await reviewCall(`/task-requests/${a.taskRid}/review`, {
		type: "APPROVE",
		subtasks: [{ id: "s1", version: "1" }],
	});
	const reviewed = await (
		await call("PUT", "/search/task-requests/counts", {
			globalFilters: [title(tag)],
			subFilters: {
				pending: [status(["PENDING_APPROVAL"])],
				approved: [status(["APPROVED"])],
				byMe: [{ type: "reviewedBy", reviewedBy: { userIds: [reviewerId] } }],
			},
		})
	).json();
	expect(reviewed.subCounts).toEqual({ pending: 1, approved: 1, byMe: 1 });
});

test("review, invoke and close move a task through its states", async () => {
	const task = await (
		await call("POST", "/task-requests/create", {
			taskType: "x",
			subtasks: [
				{ id: "s1", version: "1" },
				{ id: "s2", version: "1" },
			],
		})
	).json();
	const rid = task.taskRid;
	expect((await call("PUT", `/task-requests/${rid}/invoke`)).status).toBe(409);

	const first = await (
		await reviewCall(`/task-requests/${rid}/review`, {
			type: "APPROVE",
			subtasks: [{ id: "s1", version: "1" }],
		})
	).json();
	expect(first.subtasks[0].approvalStatus).toBe("APPROVED");
	expect(first.subtasks[0].reviews[0].user).toBe(reviewer.id);
	expect(
		(await (await call("GET", `/task-requests/${rid}`)).json()).status,
	).toBe("PENDING_APPROVAL");

	await reviewCall(`/task-requests/${rid}/review`, {
		type: "APPROVE",
		subtasks: [{ id: "s2", version: "1" }],
	});
	expect(
		(await (await call("GET", `/task-requests/${rid}/minimal`)).json()).status,
	).toBe("APPROVED");

	const invoked = await (
		await call("PUT", `/task-requests/${rid}/invoke`)
	).json();
	expect(invoked.status).toBe("APPROVED_AND_COMPLETED");
	expect(
		(
			await reviewCall(`/task-requests/${rid}/review`, {
				type: "APPROVE",
				subtasks: [{ id: "s1" }],
			})
		).status,
	).toBe(409);

	const rejected = await (
		await call("POST", "/task-requests/create", {
			taskType: "x",
			subtasks: [{ id: "s1", version: "1" }],
		})
	).json();
	await reviewCall(`/task-requests/${rejected.taskRid}/review`, {
		type: "DISAPPROVE",
		reason: "no",
		subtasks: [{ id: "s1", version: "1" }],
	});
	expect(
		(await (await call("GET", `/task-requests/${rejected.taskRid}`)).json())
			.status,
	).toBe("DISAPPROVED");
	expect(
		(await call("PUT", `/task-requests/${rejected.taskRid}/close`)).status,
	).toBe(204);
	expect(
		(await (await call("GET", `/task-requests/${rejected.taskRid}`)).json())
			.status,
	).toBe("DISAPPROVED_AND_CLOSED");

	const open = await (
		await call("POST", "/task-requests/create", { taskType: "x" })
	).json();
	const closed = await (
		await call("PUT", "/task-requests/batch/close", [open.taskRid, "missing"])
	).json();
	expect(closed).toEqual([open.taskRid]);
	expect(
		(await (await call("GET", `/task-requests/${open.taskRid}`)).json()).status,
	).toBe("CLOSED");
});

test("drafts publish, updates keep identity and unknown tasks 404", async () => {
	const draft = await (
		await call("POST", "/task-requests/create", { taskType: "x", draft: true })
	).json();
	expect(
		(
			await (
				await call("PUT", `/task-requests/${draft.taskRid}/publish-draft`)
			).json()
		).status,
	).toBe("PENDING_APPROVAL");

	const updated = await (
		await call("POST", `/task-requests/${draft.taskRid}/update-reviewers`, {
			reviewers: ["u1", { userId: "u2" }],
			creator: "spoof",
			taskRid: "spoof",
		})
	).json();
	expect(updated.reviewers).toEqual(["u1", { userId: "u2" }]);
	expect(updated.taskRid).toBe(draft.taskRid);
	expect(updated.creator).toBe(me.id);

	const batch = await (
		await call("PUT", "/task-requests/batch/task-requests", {
			taskRids: [draft.taskRid, "ri.missing"],
		})
	).json();
	expect(Object.keys(batch)).toEqual([draft.taskRid]);
	const minimal = await (
		await call("PUT", "/task-requests/batch/task-requests/minimal", [
			draft.taskRid,
		])
	).json();
	expect(minimal[draft.taskRid].request).toBeUndefined();

	const missing = await call("GET", "/task-requests/ri.missing");
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe(
		"TaskRequestService:TaskRequestNotFound",
	);
	expect(
		await (
			await call("GET", `/task-requests/${draft.taskRid}/can-creator-view`)
		).json(),
	).toBe(true);
});

test("graphql resolvers expose, review, edit and close a task", async () => {
	const { approvalResolvers, invocations } = await import(
		"../services/approvals"
	);
	const lookup = (args: { rid: string }) =>
		args.rid === "ri.compass.main.folder.p1"
			? { rid: args.rid, name: "p1" }
			: undefined;
	const resolvers = approvalResolvers(lookup, () => ({
		__typename: "User",
		id: me.id,
	}));
	const task = await (
		await call("POST", "/task-requests/create", {
			taskType: "compass:request-access-to-resource",
			title: "gql access",
			description: "please",
			request: { projectRid: "ri.compass.main.folder.p1" },
			subtasks: [{ id: "s1", version: "1" }],
			reviewers: ["u1"],
		})
	).json();
	const rid = task.taskRid;

	const read = (await resolvers.approvalRequest({ rid })) as any;
	expect(read.__typename).toBe("ResourceAccessRequest");
	expect(read.status).toBe("PENDING_APPROVAL");
	expect(read.created.user.id).toBe(me.id);
	expect(read.project.metadata.name).toBe("p1");
	expect(read.project.metadata.alias).toBe(explicitNull);
	expect(read.description).toBe("please");
	expect(read.reviewers.map((entry: any) => entry.id)).toEqual(["u1"]);
	expect(read.latestVersion.subRequests[0].status).toBe("PENDING");
	expect(await resolvers.approvalRequest({ rid: "ri.missing" })).toBeNull();

	const edited = (await resolvers.updateApprovalRequest({
		rid,
		title: "renamed",
		description: "later",
	})) as any;
	expect([edited.title, edited.description]).toEqual(["renamed", "later"]);
	const changed = (await resolvers.updateApprovalRequestReviewers({
		taskRid: rid,
		principalIdsToAdd: ["u2", reviewer.id],
		principalIdsToRemove: ["u1"],
	})) as any;
	expect(changed.request.reviewers.map((entry: any) => entry.id)).toEqual([
		"u2",
		reviewer.id,
	]);

	const ownReview = (await resolvers.reviewApprovalSubRequests({
		rid,
		reviewType: "APPROVE",
		subRequestIdAndVersions: [{ id: "s1", version: "1" }],
	})) as any;
	expect(ownReview.status).toBe("PENDING_APPROVAL");
	expect(ownReview.latestVersion.subRequests[0].reviews).toEqual([]);
	expect(
		ownReview.latestVersion.subRequests[0].permissions.canFullyApprove,
	).toBe(false);
	const approved = (await as(reviewer, () =>
		resolvers.reviewApprovalSubRequests({
			rid,
			reviewType: "APPROVE",
			subRequestIdAndVersions: [{ id: "s1", version: "1" }],
		}),
	)) as any;
	expect(approved.status).toBe("APPROVED");
	expect(approved.latestVersion.subRequests[0].reviews[0].reviewType).toBe(
		"APPROVE",
	);
	const invoked = (await resolvers.invokeApprovalRequest({ rid })) as any;
	expect(invoked.status).toBe("APPROVED_AND_COMPLETED");
	await invocations.get(rid);
	expect(
		(await (await call("GET", `/task-requests/${rid}`)).json()).appliedActions,
	).toEqual([]);

	const other = await (
		await call("POST", "/task-requests/create", { taskType: "x" })
	).json();
	expect(
		((await resolvers.closeApprovalRequest({ rid: other.taskRid })) as any)
			.status,
	).toBe("CLOSED");

	const draft = await (
		await call("POST", "/task-requests/create", { taskType: "x", draft: true })
	).json();
	expect(
		(
			(await resolvers.publishDraftApprovalRequest({
				rid: draft.taskRid,
			})) as any
		).status,
	).toBe("PENDING_APPROVAL");
});

test("reviews only target existing subtasks and reject unknown review types", async () => {
	const task = await (
		await call("POST", "/task-requests/create", {
			taskType: "x",
			subtasks: [{ id: "s1", version: "1" }],
		})
	).json();
	const rid = task.taskRid;

	const ghost = await (
		await reviewCall(`/task-requests/${rid}/review`, {
			type: "APPROVE",
			subtasks: [{ id: "ghost", version: "1" }],
		})
	).json();
	expect(ghost.subtasks).toEqual([]);

	const typo = await reviewCall(`/task-requests/${rid}/review`, {
		type: "REJECT",
		subtasks: [{ id: "s1", version: "1" }],
	});
	expect(typo.status).toBe(400);
	expect((await typo.json()).errorName).toBe("Default:InvalidArgument");

	const after = await (await call("GET", `/task-requests/${rid}`)).json();
	expect(after.subtasks.map((subtask: any) => subtask.id)).toEqual(["s1"]);
	expect(after.subtasks[0].approvalStatus).toBe("PENDING");
	expect(after.status).toBe("PENDING_APPROVAL");
});

test("only listed reviewers, and admins when none are listed, may review, never the creator", async () => {
	const make = async (reviewers: unknown[]) =>
		(
			await call("POST", "/task-requests/create", {
				taskType: "x",
				reviewers,
				subtasks: [{ id: "s1", version: "1" }],
			})
		).json();
	const body = { type: "APPROVE", subtasks: [{ id: "s1", version: "1" }] };

	const listed = await make([{ userId: reviewer.id }]);
	const path = `/task-requests/${listed.taskRid}/review`;
	const creator = await call("POST", path, body);
	expect(creator.status).toBe(403);
	expect((await creator.json()).errorName).toBe("Default:PermissionDenied");
	const stranger = await reviewCall(path, body, outsider);
	expect(stranger.status).toBe(403);
	expect((await stranger.json()).errorName).toBe("Default:PermissionDenied");
	expect(
		(await (await call("GET", `/task-requests/${listed.taskRid}`)).json())
			.subtasks[0].reviews,
	).toEqual([]);
	const spoof = await as(outsider, () =>
		call("POST", `${path}-on-behalf-of`, body, { "on-behalf-of": reviewer.id }),
	);
	expect(spoof.status).toBe(403);
	expect((await reviewCall(path, body)).status).toBe(200);
	const delegated = await make([{ userId: outsider.id }]);
	const onBehalf = await as(reviewer, () =>
		call(
			"POST",
			`/task-requests/${delegated.taskRid}/review-on-behalf-of`,
			body,
			{ "on-behalf-of": outsider.id },
		),
	);
	expect(onBehalf.status).toBe(200);
	expect((await onBehalf.json()).subtasks[0].reviews[0].user).toBe(outsider.id);

	const open = await make([]);
	const openPath = `/task-requests/${open.taskRid}/review`;
	expect((await reviewCall(openPath, body, outsider)).status).toBe(403);
	expect((await call("POST", openPath, body)).status).toBe(403);
	expect((await reviewCall(openPath, body)).status).toBe(200);
});

test("group membership policies persist, version and deactivate", async () => {
	const { createGroup, createUser } = await import("../lib/accounts");
	const approver = await createUser({ username: `policy-approver-${crypto.randomUUID().slice(0, 8)}` });
	const group = await createGroup(`policy-group-${crypto.randomUUID().slice(0, 8)}`);
	const groupRid = `ri.multipass..group.${group.id}`;
	const created = await (
		await call("POST", "/policy/task/create", {
			name: "two approvals",
			subtaskType: "multipass:add-internal-realm-group-member",
			contextParam: { param: "groupRid", values: [groupRid], includeDescendants: false },
			argumentFilters: [],
			tags: [],
			approvalRequirements: {
				type: "principal",
				principal: {
					principals: [{ type: "user", user: approver.id }],
					mode: { type: "minApprovals", minApprovals: { minApprovals: 1 } },
					contributorsCanApprove: true,
				},
			},
			reviewerAssignmentPolicy: { allEligibleApprovers: {}, type: "allEligibleApprovers" },
		})
	).json();
	expect(created.policyRid).toMatch(/^ri\.approvals\.main\.task-policy\./);
	expect(created.active).toBe(true);
	expect(created.isDefault).toBe(false);
	expect(created.subtaskType).toBe("multipass:add-internal-realm-group-member");
	expect(created.contextParam).toEqual({
		param: "groupRid",
		values: [groupRid],
		includeDescendants: false,
	});

	const listed = await (
		await call("GET", `/policy/task/resource/${groupRid}`)
	).json();
	const defaultRid = `ri.approvals.main.task-policy.default-group-${group.id}`;
	expect(listed.map((entry: { policyRid: string }) => entry.policyRid)).toEqual([
		defaultRid,
		created.policyRid,
	]);
	expect(listed[0].isDefault).toBe(true);
	expect(listed[0].subtaskType).toBe("multipass:add-internal-realm-group-member");
	const byRid = await (
		await call("GET", `/policy/task/${created.policyRid}`)
	).json();
	expect(byRid.policyRid).toBe(created.policyRid);
	expect((await call("GET", "/policy/task/ri.approvals.main.task-policy.nope")).status).toBe(404);

	const stale = await call(
		"POST",
		`/policy/task/update/${created.policyRid}?policyVersion=99`,
		{ name: "renamed" },
	);
	expect(stale.status).toBe(409);
	expect((await stale.json()).errorName).toBe(
		"Approvals:PolicyVersionPreconditionFailed",
	);
	const updated = await (
		await call(
			"POST",
			`/policy/task/update/${created.policyRid}?policyVersion=${created.version}`,
			{
				name: "renamed",
				contextParamFilterUpdate: { values: [groupRid], includeDescendants: false },
				approvalRequirements: created.approvalRequirements,
			},
		)
	).json();
	expect([updated.name, updated.version]).toEqual(["renamed", created.version + 1]);

	expect(
		(await call("DELETE", `/policy/task/delete/${created.policyRid}`)).status,
	).toBe(204);
	expect(
		(await (await call("GET", `/policy/task/resource/${groupRid}`)).json()).map(
			(entry: { policyRid: string }) => entry.policyRid,
		),
	).toEqual([defaultRid]);
	const inactive = await (
		await call("GET", `/policy/task/resource/${groupRid}?includeInactive=true`)
	).json();
	expect(inactive[1].active).toBe(false);
	expect(
		(await call("DELETE", "/policy/task/delete/ri.approvals.main.task-policy.nope"))
			.status,
	).toBe(404);
});

test("multipass groups get a default policy listing their managers", async () => {
	const { createGroup, createUser } = await import("../lib/accounts");
	const { modifyManagers } = await import("../services/_multipass-group-settings");
	const manager = await createUser({ username: `default-manager-${crypto.randomUUID().slice(0, 8)}` });
	const group = await createGroup(`default-group-${crypto.randomUUID().slice(0, 8)}`);
	await modifyManagers(group.id, { newMemberManagers: [manager.id] });
	const [policy] = await (
		await call("GET", `/policy/task/resource/ri.multipass..group.${group.id}`)
	).json();
	expect(policy.isDefault).toBe(true);
	expect(policy.approvalRequirements.principal.principals).toEqual([
		{ type: "user", user: manager.id },
	]);
	const byRid = await (await call("GET", `/policy/task/${policy.policyRid}`)).json();
	expect(byRid.policyRid).toBe(policy.policyRid);
	const update = await call("POST", `/policy/task/update/${policy.policyRid}`, { name: "x" });
	expect(update.status).toBe(409);
	expect(
		(await call("DELETE", `/policy/task/delete/${policy.policyRid}`)).status,
	).toBe(409);
});

test("group membership tasks without a policy need a group manager approval", async () => {
	const { createGroup, createUser } = await import("../lib/accounts");
	const { modifyManagers } = await import("../services/_multipass-group-settings");
	const tag = crypto.randomUUID().slice(0, 8);
	const manager = await createUser({ username: `gm-manager-${tag}` });
	const subject = await createUser({ username: `gm-subject-${tag}` });
	const group = await createGroup(`gm-group-${tag}`);
	await modifyManagers(group.id, { newMemberManagers: [manager.id] });
	const task = await (
		await call("POST", "/task-requests/create", {
			taskType: "multipass:add-internal-realm-group-member",
			title: `default ${tag}`,
			reviewers: [{ userId: reviewer.id }],
			subtasks: [{ id: "s1", version: "1", groupId: group.id, principal: { id: subject.id } }],
		})
	).json();
	const rid = task.taskRid;
	const body = { type: "APPROVE", subtasks: [{ id: "s1", version: "1" }] };
	expect((await reviewCall(`/task-requests/${rid}/review`, body)).status).toBe(200);
	expect((await (await call("GET", `/task-requests/${rid}`)).json()).status).toBe(
		"PENDING_APPROVAL",
	);
	const managerUser: CurrentUser = {
		id: manager.id,
		username: manager.username,
		displayName: manager.username,
		email: "",
		isAdmin: false,
	};
	expect((await reviewCall(`/task-requests/${rid}/review`, body, managerUser)).status).toBe(
		200,
	);
	expect((await (await call("GET", `/task-requests/${rid}`)).json()).status).toBe("APPROVED");
});

test("policies decide suggested reviewers, who may review and when a subtask is approved", async () => {
	const { changeMembers, createGroup, createUser, refreshPrincipals } = await import(
		"../lib/accounts"
	);
	const tag = crypto.randomUUID().slice(0, 8);
	const first = await createUser({ username: `pol-first-${tag}` });
	const subject = await createUser({ username: `pol-subject-${tag}` });
	const second = await createUser({ username: `pol-second-${tag}` });
	const target = await createGroup(`pol-target-${tag}`);
	const approvers = await createGroup(`pol-approvers-${tag}`);
	await changeMembers(approvers.id, [first.id, second.id], []);
	await refreshPrincipals();
	const groupRid = `ri.multipass..group.${target.id}`;
	const policy = await (
		await call("POST", "/policy/task/create", {
			name: "two of the approver group",
			subtaskType: "multipass:add-internal-realm-group-member",
			contextParam: { param: "groupRid", values: [groupRid], includeDescendants: false },
			approvalRequirements: {
				type: "principal",
				principal: {
					principals: [
						{ type: "user", user: first.id },
						{ type: "user", user: second.id },
					],
					mode: { type: "minApprovals", minApprovals: { minApprovals: 2 } },
					contributorsCanApprove: true,
				},
			},
		})
	).json();

	const task = await (
		await call("POST", "/task-requests/create", {
			taskType: "multipass:add-internal-realm-group-member",
			title: `membership ${tag}`,
			subtasks: [
				{
					id: "s1",
					version: "1",
					groupId: target.id,
					principal: { id: subject.id },
				},
			],
		})
	).json();
	const rid = task.taskRid;

	const suggested = await (
		await call("PUT", "/task-requests/batch/suggested-reviewers", [rid, "ri.missing"])
	).json();
	expect(suggested["ri.missing"]).toEqual([]);
	expect([...suggested[rid]].sort()).toEqual([first.id, second.id].sort());

	const body = { type: "APPROVE", subtasks: [{ id: "s1", version: "1" }] };
	const stranger = await reviewCall(`/task-requests/${rid}/review`, body, outsider);
	expect(stranger.status).toBe(403);
	const firstUser: CurrentUser = {
		id: first.id,
		username: first.username,
		displayName: first.username,
		email: "",
		isAdmin: false,
	};
	const secondUser: CurrentUser = { ...firstUser, id: second.id, username: second.username };
	expect(
		(await reviewCall(`/task-requests/${rid}/review`, body, firstUser)).status,
	).toBe(200);
	expect(
		(await (await call("GET", `/task-requests/${rid}`)).json()).status,
	).toBe("PENDING_APPROVAL");
	expect(
		(await reviewCall(`/task-requests/${rid}/review`, body, secondUser)).status,
	).toBe(200);
	const approved = await (await call("GET", `/task-requests/${rid}`)).json();
	expect(approved.status).toBe("APPROVED");

	const { approvalResolvers } = await import("../services/approvals");
	const resolvers = approvalResolvers(
		() => undefined,
		() => ({ __typename: "User", id: me.id }),
	);
	const view = (await resolvers.approvalRequest({ rid })) as any;
	const applicable = view.latestVersion.subRequests[0].applicablePolicies;
	expect(applicable).toHaveLength(1);
	expect(applicable[0].policy.rid).toBe(policy.policyRid);
	expect(applicable[0].policy.requirements.requiredApprovals).toBe(2);
	expect(applicable[0].policy.requirements.numPrincipals).toBe(2);
	expect(applicable[0].policyApprovalRequirementsMet).toBe(true);
	expect(applicable[0].approvingReviews).toHaveLength(2);
	expect(view.invocationBlockers).toEqual([]);

	const invoked = await (await call("PUT", `/task-requests/${rid}/invoke`)).json();
	expect(invoked.status).toBe("APPROVED_AND_COMPLETED");
	expect(invoked.appliedActions).toEqual([`group:${target.id}:${subject.id}`]);
	const { getUser } = await import("../lib/accounts");
	expect((await getUser(subject.id))?.groups).toContain(target.id);

	await call("DELETE", `/policy/task/delete/${policy.policyRid}`);
});

test("invoke grants compass roles and leaves unknown approval task shapes opaque", async () => {
	const { grantsOf } = await import("../services/compass-extras");
	const { approvalResolvers } = await import("../services/approvals");
	const resourceRid = "ri.compass.main.folder.invoke-demo";
	const task = await (
		await call("POST", "/task-requests/create", {
			taskType: "compass:request-access-to-resource",
			title: "grant demo",
			request: { projectRid: resourceRid },
			subtasks: [
				{
					id: "s1",
					version: "1",
					roles: ["compass:view"],
					principal: { id: outsider.id },
				},
			],
		})
	).json();
	const rid = task.taskRid;
	await reviewCall(`/task-requests/${rid}/review`, {
		type: "APPROVE",
		subtasks: [{ id: "s1", version: "1" }],
	});
	const invoked = await (await call("PUT", `/task-requests/${rid}/invoke`)).json();
	expect(invoked.status).toBe("APPROVED_AND_COMPLETED");
	expect(invoked.appliedActions).toEqual([`role:${resourceRid}:${outsider.id}`]);
	expect(grantsOf(resourceRid)).toContainEqual({
		role: "compass:view",
		principal: { type: "USER", id: outsider.id },
	});

	const opaque = await (
		await call("POST", "/task-requests/create", {
			taskType: "ontology-metadata:approvals",
			title: "opaque",
			subtasks: [{ id: "s1", version: "1" }],
			request: { ontology: { rid: "ri.ontology.main.ontology.opaque" } },
		})
	).json();
	const resolvers = approvalResolvers(
		() => undefined,
		() => ({ __typename: "User", id: me.id }),
	);
	const opaqueView = (await resolvers.approvalRequest({ rid: opaque.taskRid })) as any;
	expect(opaqueView.latestVersion.subRequests).toHaveLength(1);
	expect(opaqueView.latestVersion.subRequests[0].resource).toBe(explicitNull);
	expect(opaqueView.latestVersion.subRequests[0].applicablePolicies).toEqual([]);
	await reviewCall(`/task-requests/${opaque.taskRid}/review`, {
		type: "APPROVE",
		subtasks: [{ id: "s1", version: "1" }],
	});
	const completed = await (
		await call("PUT", `/task-requests/${opaque.taskRid}/invoke`)
	).json();
	expect(completed.status).toBe("APPROVED_AND_COMPLETED");
	expect(completed.appliedActions).toEqual([]);

	const absent = await (
		await call("POST", "/task-requests/create", {
			taskType: "multipass:add-internal-realm-group-member",
			title: "missing group",
			subtasks: [
				{
					id: "s1",
					version: "1",
					groupId: "00000000-0000-4000-8000-00000000dead",
					principal: { id: outsider.id },
				},
			],
		})
	).json();
	await reviewCall(`/task-requests/${absent.taskRid}/review`, {
		type: "APPROVE",
		subtasks: [{ id: "s1", version: "1" }],
	});
	const failed = await call("PUT", `/task-requests/${absent.taskRid}/invoke`);
	expect(failed.status).toBe(409);
	expect((await failed.json()).errorName).toBe(
		"Approvals:TaskRequestNotInvokable",
	);
	expect(
		(await (await call("GET", `/task-requests/${absent.taskRid}`)).json()).status,
	).toBe("APPROVED");
});

test("invoke releases a deletion context waiting for approval", async () => {
	const { default: deletionCoordinator } = await import(
		"../services/deletion-coordinator"
	);
	const dcCall = async (method: string, path: string, payload?: unknown) => {
		const url = new URL(`http://localhost/deletion-coordinator/api${path}`);
		const response = await deletionCoordinator.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload ?? {},
		});
		if (!response) throw new Error(`Unhandled ${method} ${path}`);
		return response.json();
	};
	const context = await dcCall("POST", "/deletion-contexts", {
		name: "Delete For Approval",
		seed: { type: "project", project: "ri.compass.main.folder.proj-demo" },
	});
	expect(context.status).toBe("WAITING_FOR_APPROVAL");

	const task = await (
		await call("POST", "/task-requests/create", {
			taskType: "deletion-coordinator:delete",
			title: "delete demo",
			subtasks: [
				{ id: "s1", version: "1", deletionContextRid: context.rid },
			],
		})
	).json();
	const linked = await dcCall("GET", `/deletion-contexts/${task.taskRid}`);
	expect(linked.rid).toBe(context.rid);
	expect(linked.useApprovalsService).toBe(true);
	expect(linked.approvalsTaskRid).toBe(task.taskRid);
	const byContext = await (
		await call("GET", `/task-requests/${context.rid}`)
	).json();
	expect(byContext.taskRid).toBe(task.taskRid);
	await reviewCall(`/task-requests/${task.taskRid}/review`, {
		type: "APPROVE",
		subtasks: [{ id: "s1", version: "1" }],
	});
	const invoked = await (
		await call("PUT", `/task-requests/${task.taskRid}/invoke`)
	).json();
	expect(invoked.appliedActions).toEqual([`deletion:${context.rid}`]);
	const after = await dcCall("GET", `/deletion-contexts/${context.rid}`);
	expect(after.status).toBe("NOT_STARTED");
	expect(after.transitions.at(-1).type).toBe("approved");

	const second = await dcCall("POST", "/deletion-contexts", {
		name: "Delete Then Close",
		seed: { type: "project", project: "ri.compass.main.folder.proj-demo" },
	});
	const closing = await (
		await call("POST", "/task-requests/create", {
			taskType: "deletion-coordinator:delete",
			title: "delete then close",
			subtasks: [{ id: "s1", version: "1", deletionContextRid: second.rid }],
		})
	).json();
	await call("PUT", `/task-requests/${closing.taskRid}/close`);
	const rejected = await dcCall("GET", `/deletion-contexts/${second.rid}`);
	expect(rejected.status).toBe("REJECTED");
});

test("notifications reach the right people with object arguments and task comments notify participants", async () => {
	const { listNotifications } = await import("../services/notifications");
	const { default: comments } = await import("../services/comments");
	const { fallbackUser } = await import("../lib/current-user");
	const mine = () => as(fallbackUser, () => listNotifications());
	const theirs = (user: CurrentUser) => as(user, () => listNotifications());
	const typesOf = (list: ReturnType<typeof listNotifications>, rid: string) =>
		list
			.filter((entry) => entry.notification.arguments.task?.rid === rid)
			.map((entry) => entry.notification.type);

	const task = await (
		await as(fallbackUser, () =>
			call("POST", "/task-requests/create", {
				taskType: "compass:request-access-to-resource",
				title: "notify",
				reviewers: [reviewer.id],
				subtasks: [{ id: "s1", version: "1" }],
			}),
		)
	).json();
	expect(typesOf(theirs(reviewer), task.taskRid)).toEqual([
		"approvals:added-as-reviewer",
	]);
	expect(typesOf(mine(), task.taskRid)).toEqual(["approvals:request-created"]);
	expect(typesOf(theirs(outsider), task.taskRid)).toEqual([]);
	const added = theirs(reviewer).find(
		(entry) => entry.notification.arguments.task?.rid === task.taskRid,
	);
	expect(added?.notification.arguments).toEqual({
		task: { rid: task.taskRid },
		author: { id: fallbackUser.id },
	});
	expect(added?.notification.created.user.id).toBe(fallbackUser.id);

	await as(fallbackUser, () =>
		call("POST", `/task-requests/${task.taskRid}/update-reviewers`, {
			reviewers: [reviewer.id, outsider.id],
		}),
	);
	expect(typesOf(theirs(outsider), task.taskRid)).toEqual([
		"approvals:added-as-reviewer",
	]);
	expect(typesOf(theirs(reviewer), task.taskRid)).toEqual([
		"approvals:added-as-reviewer",
	]);

	await as(fallbackUser, () =>
		call("POST", `/task-requests/${task.taskRid}/notify-reviewer`),
	);
	expect(typesOf(theirs(reviewer), task.taskRid)).toEqual([
		"approvals:reviewer-nudge",
		"approvals:added-as-reviewer",
	]);

	const url = new URL(
		`http://localhost/comments/api/${task.taskRid}/comments`,
	);
	await as(reviewer, () =>
		comments.handle({
			req: new Request(url, { method: "POST" }),
			url,
			path: url.pathname,
			method: "POST",
			body: async () => ({
				content: { text: "looks fine", references: [] },
				locator: "s1",
				channels: [],
			}),
		}),
	);
	const comment = mine().find(
		(entry) =>
			entry.notification.type === "foundry-comments:comment-created",
	);
	expect(comment?.notification.arguments).toEqual({
		author: { id: reviewer.id },
		resource: { rid: task.taskRid },
		commentText: "looks fine",
	});
	expect(
		theirs(reviewer).some(
			(entry) => entry.notification.type === "foundry-comments:comment-created",
		),
	).toBe(false);

	await as(reviewer, () =>
		call("PUT", `/task-requests/${task.taskRid}/close`),
	);
	expect(typesOf(mine(), task.taskRid)).toContain("approvals:request-closed");
	const closed = mine().find(
		(entry) => entry.notification.type === "approvals:request-closed",
	);
	expect(closed?.notification.arguments.author).toEqual({ id: reviewer.id });
});

test("invoking an import request adds the references to the project", async () => {
	const { state } = await import("../lib/compass-state");
	const stamp = new Date().toISOString();
	const entry = (name: string, type: "compass-project" | "dataset") => ({
		rid: `ri.compass.main.${type === "dataset" ? "dataset" : "folder"}.${crypto.randomUUID()}`,
		name: `${name}-${crypto.randomUUID().slice(0, 8)}`,
		type,
		parent: "ri.compass.main.folder.home",
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	const project = entry("importing", "compass-project");
	const source = entry("imported", "dataset");
	resources.push(project, source);
	const task = await (
		await call("POST", "/task-requests/create", {
			taskType: "compass:import-resource-request",
			title: "add reference",
			request: { projectRid: project.rid },
			subtasks: [{ id: "s1", version: "1", resource: { rid: source.rid } }],
		})
	).json();
	await reviewCall(`/task-requests/${task.taskRid}/review`, {
		type: "APPROVE",
		subtasks: [{ id: "s1", version: "1" }],
	});
	expect(state.imports[project.rid] ?? []).toEqual([]);
	const invoked = await (
		await call("PUT", `/task-requests/${task.taskRid}/invoke`)
	).json();
	expect(invoked.status).toBe("APPROVED_AND_COMPLETED");
	expect(invoked.appliedActions).toEqual([`import:${project.rid}:${source.rid}`]);
	expect(state.imports[project.rid]).toEqual([source.rid]);
});

test("ontology approval tasks are proposals only when they carry a branch", async () => {
	const { approvalResolvers } = await import("../services/approvals");
	const resolvers = approvalResolvers(
		() => undefined,
		() => ({ __typename: "User", id: me.id }),
	);
	const typename = async (request: Record<string, unknown>) => {
		const task = await (
			await call("POST", "/task-requests/create", {
				taskType: "ontology-metadata:approvals",
				title: "proposal",
				request,
			})
		).json();
		const read = (await resolvers.approvalRequest({ rid: task.taskRid })) as {
			__typename: string;
		};
		return read.__typename;
	};
	expect(
		await typename({ ontologyBranchRid: "ri.ontology.main.branch.b1" }),
	).toBe("OntologyChangeProposal");
	expect(await typename({})).toBe("ApprovalRequest");
});

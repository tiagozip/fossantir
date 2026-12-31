import { beforeAll, expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { createGroup, createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";

await migrate();
const { default: approvals } = await import("../services/approvals");

const suffix = crypto.randomUUID().slice(0, 8);

const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
});

let owner: CurrentUser;
let attacker: CurrentUser;
let groupId: string;

const call = async (
	user: CurrentUser,
	method: string,
	path: string,
	payload: unknown = {},
) => {
	const url = new URL(`http://localhost/approvals/api${path}`);
	const response = await userContext.run(user, () =>
		approvals.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload,
		}),
	);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

beforeAll(async () => {
	owner = as(await createUser({ username: `s03-owner-${suffix}` }));
	attacker = as(await createUser({ username: `s03-attacker-${suffix}` }));
	groupId = (await createGroup(`s03-privileged-${suffix}`)).id;
});

test("a stranger cannot add themselves as a reviewer of someone else's task", async () => {
	const task = await (
		await call(owner, "POST", "/task-requests/create", {
			taskType: "multipass:add-internal-realm-group-member",
			title: `s03 membership ${suffix}`,
			subtasks: [{ id: "s1", version: "1", groupId, principal: owner.id }],
		})
	).json();

	const hijack = await call(attacker, "POST", `/task-requests/${task.taskRid}/update-reviewers`, {
		reviewers: [attacker.id],
	});
	expect(hijack.status).toBe(403);

	const stored = await (await call(owner, "GET", `/task-requests/${task.taskRid}`)).json();
	expect(stored.reviewers).toEqual([]);
});

test("a stranger cannot rewrite the body of someone else's task", async () => {
	const task = await (
		await call(owner, "POST", "/task-requests/create", {
			taskType: "x",
			title: `s03 body ${suffix}`,
			subtasks: [{ id: "s1", version: "1" }],
		})
	).json();

	const rewritten = await call(attacker, "POST", `/task-requests/${task.taskRid}`, {
		taskType: "multipass:add-internal-realm-group-member",
		title: "poisoned",
		subtasks: [{ id: "s1", version: "1", groupId, principal: attacker.id }],
	});
	expect(rewritten.status).toBe(403);

	const stored = await (await call(owner, "GET", `/task-requests/${task.taskRid}`)).json();
	expect(stored.title).toBe(`s03 body ${suffix}`);
});

test("self-approved group membership tasks do not grant membership to their creator", async () => {
	const task = await (
		await call(attacker, "POST", "/task-requests/create", {
			taskType: "multipass:add-internal-realm-group-member",
			title: `s03 escalation ${suffix}`,
			subtasks: [{ id: "s1", version: "1", groupId, principal: attacker.id }],
			reviewers: [attacker.id],
		})
	).json();

	const review = await call(attacker, "POST", `/task-requests/${task.taskRid}/review`, {
		type: "APPROVE",
		subtasks: [{ id: "s1", version: "1" }],
	});
	expect(review.status).toBe(403);

	const invoke = await call(attacker, "PUT", `/task-requests/${task.taskRid}/invoke`);
	expect(invoke.status).toBe(409);

	const members =
		await pg`select 1 from group_members where group_id = ${groupId} and user_id = ${attacker.id}`;
	expect(members.length).toBe(0);
});

test("a stranger cannot close or invoke someone else's task", async () => {
	const task = await (
		await call(owner, "POST", "/task-requests/create", {
			taskType: "x",
			title: `s03 close ${suffix}`,
			subtasks: [{ id: "s1", version: "1" }],
		})
	).json();

	const closed = await call(attacker, "PUT", `/task-requests/${task.taskRid}/close`);
	expect(closed.status).toBe(403);

	const stored = await (await call(owner, "GET", `/task-requests/${task.taskRid}`)).json();
	expect(stored.status).toBe("PENDING_APPROVAL");
});

test("a colluding non-manager reviewer cannot get the creator into a group", async () => {
	const accomplice = as(await createUser({ username: `s03-accomplice-${suffix}` }));
	const task = await (
		await call(attacker, "POST", "/task-requests/create", {
			taskType: "multipass:add-internal-realm-group-member",
			title: `s03 collusion ${suffix}`,
			reviewers: [accomplice.id],
			subtasks: [{ id: "s1", version: "1", groupId, principal: attacker.id }],
		})
	).json();
	const body = { type: "APPROVE", subtasks: [{ id: "s1", version: "1" }] };
	await call(accomplice, "POST", `/task-requests/${task.taskRid}/review`, body);
	await call(attacker, "PUT", `/task-requests/${task.taskRid}/invoke`);
	const members =
		await pg`select 1 from group_members where group_id = ${groupId} and user_id = ${attacker.id}`;
	expect(members.length).toBe(0);
});

test("a non-admin cannot mint an approval policy that names themselves for a group they do not manage", async () => {
	const forged = await call(attacker, "POST", "/policy/task/create", {
		name: "forged",
		subtaskType: "multipass:add-internal-realm-group-member",
		contextParam: {
			param: "groupId",
			values: [`ri.multipass..group.${groupId}`],
			includeDescendants: false,
		},
		approvalRequirements: {
			type: "principal",
			principal: {
				principals: [{ type: "user", user: attacker.id }],
				mode: { type: "minApprovals", minApprovals: { minApprovals: 1 } },
				contributorsCanApprove: true,
			},
		},
	});
	expect(forged.status).toBe(403);
});

test("tasks are hidden from users who are neither creator, reviewer nor admin", async () => {
	const task = await (
		await call(owner, "POST", "/task-requests/create", {
			taskType: "x",
			title: `s03 private ${suffix}`,
			subtasks: [{ id: "s1", version: "1" }],
		})
	).json();
	expect((await call(attacker, "GET", `/task-requests/${task.taskRid}`)).status).toBe(403);
	expect((await call(attacker, "GET", `/task-requests/${task.taskRid}/minimal`)).status).toBe(403);
	const batch = await (
		await call(attacker, "PUT", "/task-requests/batch/task-requests", [task.taskRid])
	).json();
	expect(Object.keys(batch)).toEqual([]);
	const found = await (
		await call(attacker, "PUT", "/search/task-requests", {
			filters: [{ type: "title", title: { type: "contains", contains: `s03 private ${suffix}` } }],
		})
	).json();
	expect(found.requests).toEqual([]);
	const ownerSees = await (
		await call(owner, "PUT", "/search/task-requests", {
			filters: [{ type: "title", title: { type: "contains", contains: `s03 private ${suffix}` } }],
		})
	).json();
	expect(ownerSees.requests.length).toBe(1);
});

test("a creator cannot forge server-owned fields on a task", async () => {
	const task = await (
		await call(owner, "POST", "/task-requests/create", {
			taskType: "x",
			title: `s03 forge ${suffix}`,
			subtasks: [{ id: "s1", version: "1" }],
			appliedActions: ["forged"],
			invocationResult: { success: true },
			compassAccessRequest: true,
		})
	).json();
	expect(task.appliedActions).toBeUndefined();
	expect(task.invocationResult).toBeUndefined();
	expect(task.compassAccessRequest).toBe(false);
	const updated = await (
		await call(owner, "POST", `/task-requests/${task.taskRid}`, {
			taskType: "x",
			appliedActions: ["forged"],
			compassAccessRequest: true,
		})
	).json();
	expect(updated.appliedActions).toBeUndefined();
	expect(updated.compassAccessRequest).toBe(false);
});

test("a colluding reviewer cannot grant roles on a resource they cannot manage", async () => {
	const { resources } = await import("../lib/store");
	const { grantsOf } = await import("../services/compass-extras");
	const accomplice = as(await createUser({ username: `s03-grant-acc-${suffix}` }));
	const rid = `ri.compass.main.dataset.s03-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid,
		name: `s03 ${suffix}`,
		type: "dataset",
		parent: "ri.compass.main.folder.proj-demo",
		createdBy: owner.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	const task = await (
		await call(attacker, "POST", "/task-requests/create", {
			taskType: "x",
			title: `s03 grant ${suffix}`,
			reviewers: [accomplice.id],
			subtasks: [
				{ id: "s1", version: "1", roleGrant: { rid, principal: attacker.id, roles: ["compass:manage"] } },
			],
		})
	).json();
	const body = { type: "APPROVE", subtasks: [{ id: "s1", version: "1" }] };
	await call(accomplice, "POST", `/task-requests/${task.taskRid}/review`, body);
	await call(attacker, "PUT", `/task-requests/${task.taskRid}/invoke`);
	expect(grantsOf(rid).some((grant) => grant.principal.id === attacker.id)).toBe(false);
});

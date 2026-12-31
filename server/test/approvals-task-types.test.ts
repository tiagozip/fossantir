import { expect, test } from "bun:test";
import { migrate } from "../db";
import { findUserByUsername } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { me } from "../lib/store";

await migrate();
const {
	default: approvals,
	applicationAccessOf,
	ingressAllowlistOf,
	subdomainRegistrationOf,
} = await import("../services/approvals");

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/approvals/api${path}`);
	const response = await approvals.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const reviewer: CurrentUser = {
	id: "00000000-0000-4000-8000-0000000000c4",
	username: "task-type-reviewer",
	displayName: "Task Type Reviewer",
	email: "task-type-reviewer@example.com",
	isAdmin: true,
};
const requester: CurrentUser = {
	id: "00000000-0000-4000-8000-0000000000d5",
	username: "task-type-requester",
	displayName: "Task Type Requester",
	email: "task-type-requester@example.com",
	isAdmin: false,
};

type Subtask = Record<string, unknown> & { id: string; version: string };

const tag = crypto.randomUUID().slice(0, 8);
const subtask = (fields: Record<string, unknown>): Subtask => ({
	id: "s1",
	version: "1",
	...fields,
});

const create = async (taskType: string, subtasks: Subtask[]) => {
	const response = await call("POST", "/task-requests/create", {
		taskType,
		title: `${taskType} ${tag}`,
		reviewers: [reviewer.id],
		subtasks,
	});
	return (await response.json()).taskRid as string;
};

const approve = (rid: string, subtasks: Subtask[]) =>
	userContext.run(reviewer, () =>
		call("POST", `/task-requests/${rid}/review`, {
			type: "APPROVE",
			subtasks: subtasks.map(({ id, version }) => ({ id, version })),
		}),
	);

const invoke = (rid: string) => call("PUT", `/task-requests/${rid}/invoke`);

test("application access approvals grant the user per application and read back", async () => {
	const application = `ri.workspace.main.application.${tag}`;
	const subtasks = [
		subtask({ application, principal: { id: requester.id } }),
	];
	const rid = await create("workspace:application-access", subtasks);
	expect((await approve(rid, subtasks)).status).toBe(200);

	const invoked = await (await invoke(rid)).json();
	expect(invoked.status).toBe("APPROVED_AND_COMPLETED");
	expect(invoked.appliedActions).toEqual([
		`application:${application}:${requester.id}`,
	]);
	expect(applicationAccessOf(application)).toEqual([requester.id]);

	const read = await (await call("GET", `/task-requests/${rid}`)).json();
	expect(read.status).toBe("APPROVED_AND_COMPLETED");
	expect(read.appliedActions).toEqual(invoked.appliedActions);
});

test("application access without a principal or application applies nothing", async () => {
	const subtasks = [subtask({ application: `ri.workspace.main.application.${tag}` })];
	const rid = await create("workspace:application-access", subtasks);
	await approve(rid, subtasks);
	const invoked = await (await invoke(rid)).json();
	expect(invoked.status).toBe("APPROVED_AND_COMPLETED");
	expect(invoked.appliedActions).toEqual([]);
});

test("user intake approvals create a disabled user in the directory", async () => {
	const username = `intake-${tag}`;
	const subtasks = [
		subtask({
			username,
			displayName: "Intake Person",
			email: `${username}@example.com`,
		}),
	];
	const rid = await create("multipass:user-intake-request-v2", subtasks);
	await approve(rid, subtasks);
	const invoked = await (await invoke(rid)).json();
	expect(invoked.status).toBe("APPROVED_AND_COMPLETED");
	expect(invoked.appliedActions).toEqual([`user:${username}`]);

	const created = await findUserByUsername(username);
	expect(created?.status).toBe("disabled");
	expect(created?.displayName).toBe("Intake Person");
	expect(created?.email).toBe(`${username}@example.com`);
});

test("user intake for a taken username stays approved and answers 409", async () => {
	const username = `intake-taken-${tag}`;
	const firstTasks = [subtask({ username })];
	const firstRid = await create("multipass:user-intake-request", firstTasks);
	await approve(firstRid, firstTasks);
	expect((await (await invoke(firstRid)).json()).appliedActions).toEqual([
		`user:${username}`,
	]);

	const subtasks = [subtask({ username })];
	const rid = await create("multipass:user-intake-request", subtasks);
	await approve(rid, subtasks);
	const refused = await invoke(rid);
	expect(refused.status).toBe(409);
	expect((await refused.json()).errorName).toBe(
		"Approvals:TaskRequestNotInvokable",
	);
	const read = await (await call("GET", `/task-requests/${rid}`)).json();
	expect(read.status).toBe("APPROVED");
	expect(read.appliedActions).toBeUndefined();
});

test("subdomain registrations store the name and refuse a duplicate", async () => {
	const subdomain = `sub-${tag}`;
	const enrollment = `ri.control-panel.main.enrollment.${tag}`;
	const subtasks = [subtask({ subdomain, enrollment })];
	const rid = await create("control-panel:register-subdomain", subtasks);
	await approve(rid, subtasks);
	const invoked = await (await invoke(rid)).json();
	expect(invoked.appliedActions).toEqual([`subdomain:${subdomain}`]);

	const stored = subdomainRegistrationOf(subdomain);
	expect(stored?.taskRid).toBe(rid);
	expect(stored?.enrollment).toBe(enrollment);
	expect(stored?.requestedBy).toBe(me.id);

	const duplicateTasks = [subtask({ subdomain })];
	const duplicate = await create("control-panel:register-subdomain", duplicateTasks);
	await approve(duplicate, duplicateTasks);
	const refused = await invoke(duplicate);
	expect(refused.status).toBe(409);
	expect(subdomainRegistrationOf(subdomain)?.taskRid).toBe(rid);
});

test("ingress changes add and remove allowlisted groups per enrollment", async () => {
	const enrollment = `ri.control-panel.main.enrollment.ingress-${tag}`;
	const first = [
		subtask({
			enrollment,
			allowedCidrGroupsToAdd: [`cidr-a-${tag}`, { id: `cidr-b-${tag}` }],
			allowedProxyProtocolCidrGroupsToAdd: [`proxy-${tag}`],
		}),
	];
	const firstRid = await create("control-panel:patch-ingress", first);
	await approve(firstRid, first);
	const firstInvoked = await (await invoke(firstRid)).json();
	expect(firstInvoked.appliedActions).toEqual([`ingress:${enrollment}`]);
	expect(ingressAllowlistOf(enrollment)).toMatchObject({
		allowedCidrGroups: [`cidr-a-${tag}`, `cidr-b-${tag}`],
		allowedProxyProtocolCidrGroups: [`proxy-${tag}`],
	});

	const second = [
		subtask({
			enrollment,
			allowedCidrGroupsToRemove: [`cidr-a-${tag}`],
			allowedCidrGroupsToAdd: [`cidr-c-${tag}`],
		}),
	];
	const secondRid = await create("control-panel:patch-ingress", second);
	await approve(secondRid, second);
	await invoke(secondRid);
	expect(ingressAllowlistOf(enrollment)).toMatchObject({
		allowedCidrGroups: [`cidr-b-${tag}`, `cidr-c-${tag}`],
		allowedProxyProtocolCidrGroups: [`proxy-${tag}`],
	});
});

test("ingress changes without an enrollment or any group apply nothing", async () => {
	const subtasks = [subtask({ allowedCidrGroupsToAdd: [`cidr-orphan-${tag}`] })];
	const rid = await create("control-panel:patch-ingress", subtasks);
	await approve(rid, subtasks);
	const invoked = await (await invoke(rid)).json();
	expect(invoked.status).toBe("APPROVED_AND_COMPLETED");
	expect(invoked.appliedActions).toEqual([]);
});

const controlPanel = (await import("../services/control-panel")).default;
const { canOpenApplication } = await import("../services/approvals");

const panel = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/control-panel/api${path}`);
	const response = await controlPanel.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	} as never);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("the control panel reads approved subdomains and ingress groups", async () => {
	const enrollment = `ri.control-panel.main.enrollment.panel-${tag}`;
	const subdomain = `panel-${tag}`;
	const subtasks = [
		subtask({
			subdomain,
			enrollment,
			allowedCidrGroupsToAdd: [`cidr-panel-${tag}`],
		}),
	];
	const register = await create("control-panel:register-subdomain", subtasks);
	await approve(register, subtasks);
	await invoke(register);
	const patch = await create("control-panel:patch-ingress", subtasks);
	await approve(patch, subtasks);
	await invoke(patch);

	const listed = await (await panel("GET", `/subdomain/enrollments/${enrollment}`)).json();
	expect(listed).toEqual([
		expect.objectContaining({
			name: subdomain,
			rid: `ri.control-panel.main.subdomain.${subdomain}`,
			enrollmentRid: enrollment,
			approvalTaskRid: register,
		}),
	]);
	expect((await (await panel("GET", `/subdomain/${subdomain}`)).json()).name).toBe(subdomain);
	expect((await panel("GET", `/subdomain/missing-${tag}`)).status).toBe(404);

	const config = await (await panel("GET", `/ingress/enrollment/${enrollment}`)).json();
	expect(config.domains).toEqual([subdomain]);
	expect(config.ingressConfiguration.allowedCidrGroups).toEqual([
		{ id: `cidr-panel-${tag}`, cidrs: [], comment: null },
	]);
	const bySubdomain = await (
		await panel("GET", `/ingress/subdomain/ri.control-panel.main.subdomain.${subdomain}`)
	).json();
	expect(bySubdomain.ingressConfiguration.allowedCidrGroups[0].id).toBe(`cidr-panel-${tag}`);
});

test("application access grants restrict who can open the application", async () => {
	const app = `restricted-${tag}`;
	const outsider = { id: crypto.randomUUID(), isAdmin: false };
	expect(canOpenApplication(app, outsider)).toBe(true);
	const subtasks = [
		subtask({
			application: `ri.workspace.main.application.${app}`,
			principal: requester.id,
		}),
	];
	const rid = await create("workspace:application-access", subtasks);
	await approve(rid, subtasks);
	await invoke(rid);
	expect(canOpenApplication(app, requester)).toBe(true);
	expect(canOpenApplication(app, outsider)).toBe(false);
	expect(canOpenApplication(app, { ...outsider, isAdmin: true })).toBe(true);
});

test("control panel reads approved ingress cidrs and subdomains over rest and graphql", async () => {
	const { enrollmentRid } = await import("../lib/workspace-settings-store");
	const { default: panel, controlPanelResolvers } = await import(
		"../services/control-panel"
	);
	const get = async (path: string) => {
		const url = new URL(`http://localhost${path}`);
		const response = await panel.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method: "GET",
			body: async () => ({}),
		});
		return response?.json();
	};
	const group = `office-${tag}`;
	const add = [
		subtask({
			enrollment: enrollmentRid,
			allowedCidrGroupsToAdd: [
				{ id: group, cidrs: ["10.0.0.0/8"], comment: "office" },
			],
		}),
	];
	const addRid = await create("control-panel:patch-ingress", add);
	await approve(addRid, add);
	await invoke(addRid);
	const update = [
		subtask({
			enrollment: enrollmentRid,
			allowedCidrGroupsToUpdate: [
				{
					id: group,
					cidrsToAdd: ["192.168.0.0/16"],
					cidrsToRemove: ["10.0.0.0/8"],
					updatedComment: "moved",
				},
			],
		}),
	];
	const updateRid = await create("control-panel:patch-ingress", update);
	await approve(updateRid, update);
	await invoke(updateRid);

	const rest = await get(`/control-panel/api/ingress/enrollment/${enrollmentRid}`);
	const restGroup = rest.ingressConfiguration.allowedCidrGroups.find(
		(g: { id: string }) => g.id === group,
	);
	expect(restGroup).toEqual({
		id: group,
		cidrs: ["192.168.0.0/16"],
		comment: "moved",
	});
	expect(rest.maxCidrsPerDomain).toBe(500);

	const node = controlPanelResolvers.enrollment({ rid: enrollmentRid }) as {
		ingressConfiguration: {
			maxCidrsPerDomain: number;
			allowedCidrGroups: { id: string; cidrs: string[] }[];
		};
		permissions: Record<string, unknown>;
	};
	expect(node.ingressConfiguration.maxCidrsPerDomain).toBe(500);
	expect(
		node.ingressConfiguration.allowedCidrGroups.find((g) => g.id === group)
			?.cidrs,
	).toEqual(["192.168.0.0/16"]);
	expect(node.permissions.canEditSubdomains).toBe(true);

	const subdomain = `graphql-${tag}`;
	const sub = [subtask({ subdomain, enrollment: enrollmentRid })];
	const subRid = await create("control-panel:register-subdomain", sub);
	await approve(subRid, sub);
	await invoke(subRid);
	const listed = await get(`/control-panel/api/subdomain/enrollments/${enrollmentRid}`);
	expect(listed.map((s: { name: string }) => s.name)).toContain(subdomain);
	expect((await get(`/control-panel/api/subdomain/${subdomain}`)).approvalTaskRid).toBe(subRid);
});

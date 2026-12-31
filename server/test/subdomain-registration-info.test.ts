import { beforeAll, expect, test } from "bun:test";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { loadServices } from "../router";
import { admin, person, sendAs } from "./_as-user";

beforeAll(loadServices);

test("registration info lists front door domains and policy patches accumulate", async () => {
	const info = (await sendAs(admin, "GET", `/control-panel/api/subdomain/enrollments/${enrollmentRid}/subdomain-registration-info`)).data;
	expect(info.frontDoorDomains.map((entry: { domain: string; subdomainsCapability: { type: string } }) => [entry.domain, entry.subdomainsCapability.type])).toEqual([["localhost", "supported"]]);
	expect(info.environmentDomainsForListeners).toEqual([]);
	const name = `policy-${crypto.randomUUID().slice(0, 8)}`;
	const task = (await sendAs(admin, "POST", "/control-panel/api/subdomain/request-subdomain-registration", { subdomain: name, enrollmentRid })).data;
	const reviewer = { ...person("policy-reviewer"), isAdmin: true };
	await sendAs(reviewer, "POST", `/approvals/api/task-requests/${task.taskRid}/review`, { type: "APPROVE", subtasks: task.subtasks.map(({ id, version }: { id: string; version: string }) => ({ id, version })) });
	await sendAs(admin, "PUT", `/approvals/api/task-requests/${task.taskRid}/invoke`, {});
	const policy = `/control-panel/api/subdomain/ri.control-panel.main.subdomain.${name}/policy`;
	const first = { principalId: "first", principalType: "USER" };
	const second = { principalId: "second", principalType: "GROUP" };
	const change = (principalsToAdd: unknown[], principalsToRemove: unknown[]) => ({ roleGrantChanges: { editor: { principalsToAdd, principalsToRemove } } });
	expect((await sendAs(admin, "PUT", policy, change([first], []))).status).toBe(204);
	expect((await sendAs(admin, "PUT", policy, change([second, first], []))).status).toBe(204);
	expect((await sendAs(admin, "GET", policy)).data).toEqual({ roleGrants: { editor: [first, second] } });
	expect((await sendAs(person("outsider"), "PUT", policy, change([], [first]))).status).toBe(403);
	await sendAs(admin, "PUT", policy, change([], [first]));
	expect((await sendAs(admin, "GET", policy)).data).toEqual({ roleGrants: { editor: [second] } });
});

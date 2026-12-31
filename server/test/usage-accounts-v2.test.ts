import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { usageAccountRid } from "../services/usage-aggregator";

const prefix = "/resource-policy-manager/api";
beforeAll(loadServices);

const call = async (method: string, operationPath: string, input: unknown = {}) => {
	const path = `${prefix}${operationPath}`;
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(input),
	});
	const res = await dispatch(req, url, path);
	if (!res) throw new Error(`Unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

const routedTemplates = [
	"/usage-accounts/v2/{enrollmentRid}",
	"/usage-accounts/v2/{usageAccountRid}",
	"/usage-accounts/v2/currently-assigned-projects/{usageAccountRid}",
	"/usage-accounts/v2/editUsageAccount/{usageAccountRid}",
	"/usage-accounts/v2/project/{projectRid}",
];

test("UsageAccountsV2Service persists accounts, assignments, and every derived lookup", async () => {
	expect(routedTemplates).toHaveLength(5);
	const project = resources.find((item) => item.type === "compass-project");
	if (!project) throw new Error("Missing seeded project");
	const enrollmentRid = `ri.test.enrollment.${crypto.randomUUID()}`;
	const otherEnrollmentRid = `ri.test.enrollment.${crypto.randomUUID()}`;
	const accountRid = `ri.resource-policy-manager..usage-account.${crypto.randomUUID()}`;
	const otherAccountRid = `ri.resource-policy-manager..usage-account.${crypto.randomUUID()}`;

	const created = await call("POST", "/usage-accounts/v2", {
		rid: accountRid,
		displayName: "Compute",
		enrollmentRid,
	});
	expect(created.usageAccount.displayName).toBe("Compute");
	await call("POST", "/usage-accounts/v2", {
		rid: otherAccountRid,
		displayName: "Other enrollment",
		enrollmentRid: otherEnrollmentRid,
	});

	const listed = await call("GET", "/usage-accounts/v2");
	expect(listed.usageAccountsWithPermissions.map((item: { usageAccount: { rid: string } }) => item.usageAccount.rid)).toContain(accountRid);
	const enrollmentList = await call("GET", `/usage-accounts/v2/${encodeURIComponent(enrollmentRid)}`);
	expect(enrollmentList.usageAccountsWithPermissions.map((item: { usageAccount: { rid: string } }) => item.usageAccount.rid)).toEqual([accountRid]);

	const updated = await call("PUT", `/usage-accounts/v2/${accountRid}`, {
		displayName: "Compute updated",
		description: "updated through the standard route",
	});
	expect(updated.usageAccount.displayName).toBe("Compute updated");
	const edited = await call("PUT", `/usage-accounts/v2/editUsageAccount/${accountRid}`, {
		displayName: "Compute edited",
	});
	expect(edited.usageAccount.displayName).toBe("Compute edited");

	await call("POST", "/usage-accounts/v2/assign", {
		projectRid: project.rid,
		usageAccountRid: accountRid,
	});
	const byProject = await call("GET", `/usage-accounts/v2/project/${encodeURIComponent(project.rid)}`);
	expect(byProject.usageAccount.rid).toBe(accountRid);
	expect((await call("POST", "/usage-accounts/v2/projects", { projectRid: project.rid })).usageAccount.rid).toBe(accountRid);
	const projectsBulk = await call("POST", "/usage-accounts/v2/projects/bulk", { projectRids: [project.rid] });
	expect(projectsBulk.usageAccountsByProjectRid[project.rid].usageAccount.rid).toBe(accountRid);

	const assigned = await call("GET", `/usage-accounts/v2/currently-assigned-projects/${accountRid}`);
	expect(assigned.projectRids).toContain(project.rid);
	const assignedPage = await call("POST", `/usage-accounts/v2/currently-assigned-projects/${accountRid}`, { pageSize: 1 });
	expect(assignedPage.values).toEqual([project.rid]);
	const namespaces = await call("PUT", "/usage-accounts/v2/namespaces", { usageAccountRids: [accountRid] });
	expect(namespaces.namespacesByUsageAccountRid[accountRid]).toContain(project.rid);

	const visible = await call("POST", "/usage-accounts/v2/visible/batch", { usageAccountRids: [accountRid, "missing"] });
	expect(visible.usageAccountsWithPermissionsByRid[accountRid].usageAccount.displayName).toBe("Compute edited");
	expect(visible.usageAccountsWithPermissionsByRid.missing).toBeUndefined();
	const enrollmentBulk = await call("POST", "/usage-accounts/v2/enrollments/bulk", { enrollmentRids: [enrollmentRid, otherEnrollmentRid] });
	expect(enrollmentBulk.usageAccountsByEnrollmentRid[enrollmentRid].usageAccountsWithPermissions).toHaveLength(1);
	expect(enrollmentBulk.usageAccountsByEnrollmentRid[otherEnrollmentRid].usageAccountsWithPermissions[0].usageAccount.rid).toBe(otherAccountRid);

	const blocked = await call("POST", "/usage-accounts/v2/can-be-deleted", { usageAccountRids: [accountRid] });
	expect(blocked.canBeDeletedByUsageAccountRid[accountRid]).toBe(false);
	await call("POST", "/usage-accounts/v2/assign/bulk", {
		projectRids: [project.rid],
		usageAccountRid,
	});
	const deletable = await call("POST", "/usage-accounts/v2/can-be-deleted", { usageAccountRids: [accountRid] });
	expect(deletable.canBeDeletedByUsageAccountRid[accountRid]).toBe(true);

	await call("DELETE", `/usage-accounts/v2/${accountRid}`);
	await call("DELETE", `/usage-accounts/v2/${otherAccountRid}`);
	const persisted = await kvGet<{ accounts: Array<[string, unknown]> }>("resource-policy-manager", "accounts");
	expect(persisted?.accounts.some(([rid]) => rid === accountRid || rid === otherAccountRid)).toBe(false);
});

test("UsageAccountsV2Service reads persisted enrollment permissions and enablement", async () => {
	const original = await kvGet("resource-policy-manager", "enrollments");
	const enrollment = {
		rid: `ri.test.enrollment.${crypto.randomUUID()}`,
		displayName: "Local test",
	};
	await kvSet("resource-policy-manager", "enrollments", [enrollment]);

	const plain = await call("GET", "/usage-accounts/enrollments");
	expect(plain.resourceManagementEnrollments).toEqual([enrollment]);
	const permitted = await call("GET", "/usage-accounts/enrollments-with-permissions");
	expect(permitted.resourceManagementEnrollments[0].permissions).toContain("VIEW_USAGE");
	const secondEnrollment = {
		rid: `ri.test.enrollment.${crypto.randomUUID()}`,
		displayName: "Second test",
	};
	await kvSet("resource-policy-manager", "enrollments", [enrollment, secondEnrollment]);
	const updatedPlain = await call("GET", "/usage-accounts/enrollments");
	expect(updatedPlain.resourceManagementEnrollments).toEqual([enrollment, secondEnrollment]);
	const updatedPermissions = await call("GET", "/usage-accounts/enrollments-with-permissions");
	expect(updatedPermissions.resourceManagementEnrollments.map((item: { resourceManagementEnrollment: { rid: string } }) => item.resourceManagementEnrollment.rid)).toEqual([enrollment.rid, secondEnrollment.rid]);
	const selected = await call("POST", "/usage-accounts/enrollments-with-permissions-by-rids", [secondEnrollment.rid, "ri.test.enrollment.missing"]);
	expect(selected.resourceManagementEnrollments).toHaveLength(1);
	expect(selected.resourceManagementEnrollments[0].resourceManagementEnrollment).toEqual(secondEnrollment);
	expect((await call("POST", "/usage-accounts/enrollments-with-permissions-by-rids", [])).resourceManagementEnrollments).toEqual([]);
	await kvSet("resource-policy-manager", "enrollments", [{ ...secondEnrollment, displayName: "Renamed" }]);
	const renamed = await call("POST", "/usage-accounts/enrollments-with-permissions-by-rids", [secondEnrollment.rid]);
	expect(renamed.resourceManagementEnrollments[0].resourceManagementEnrollment.displayName).toBe("Renamed");
	await kvSet("resource-policy-manager", "enrollments", [enrollment, secondEnrollment]);
	const repeated = await call("POST", "/usage-accounts/enrollments-with-permissions-by-rids", [secondEnrollment.rid, secondEnrollment.rid]);
	expect(repeated.resourceManagementEnrollments).toHaveLength(1);
	expect(repeated.resourceManagementEnrollments[0].resourceManagementEnrollment).toEqual(secondEnrollment);
	await kvSet("resource-policy-manager", "enrollments", []);
	expect((await call("GET", "/usage-accounts/enrollments")).resourceManagementEnrollments).toEqual([]);
	expect((await call("GET", "/usage-accounts/enrollments-with-permissions")).resourceManagementEnrollments).toEqual([]);
	expect((await call("POST", "/usage-accounts/enrollments-with-permissions-by-rids", [enrollment.rid])).resourceManagementEnrollments).toEqual([]);
	await kvSet("resource-policy-manager", "enrollments", [enrollment, secondEnrollment]);
	const v2 = await call("GET", "/usage-accounts/v2/enrollments-with-permissions");
	expect(v2.resourceManagementEnrollments).toHaveLength(2);
	expect(v2.resourceManagementEnrollments[0].resourceManagementEnrollment).toEqual(enrollment);

	await kvSet("resource-policy-manager", "usage-accounts-v2", { enabled: false });
	expect(await call("GET", "/usage-accounts/v2/enabled")).toBe(false);
	await kvSet("resource-policy-manager", "usage-accounts-v2", { enabled: true });
	expect(await call("GET", "/usage-accounts/v2/enabled")).toBe(true);
	await kvSet("resource-policy-manager", "enrollments", original ?? []);
});

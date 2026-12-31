import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import settings from "../services/workspace-settings";
import { operationRequest } from "./operation-request";

const call = (path: string, method = "POST", input?: unknown, status = 200) => operationRequest(settings, path.slice("/settings".length), method, input, status);

test("scoped settings, policies and groups read persisted values with filtering", async () => {
	const org = crypto.randomUUID();
	const enroll = crypto.randomUUID();
	await call(`/settings/enrollments/${enroll}/setting`, "PUT", { setting: { type: "platformTitle", platformTitle: "Test platform" } });
	expect((await call(`/settings/enrollments/${enroll}/settings`, "POST", { settingNames: ["PLATFORM_TITLE"] })).settings).toEqual([{ type: "platformTitle", platformTitle: "Test platform" }]);
	await call(`/settings/organizations/${org}/setting-v2`, "PUT", { type: "applicationSettings", applicationSettings: [{ applicationId: "compass", enabled: true }] });
	expect((await call(`/settings/organizations/${org}/application-settings`, "GET")).applicationSettings).toEqual([{ applicationId: "compass", enabled: true }]);
	await call(`/settings/organizations/${org}/setting-v2`, "PUT", { type: "approvalPolicy", policyBySettingName: { APPLICATION_ACCESS: "ONE_APPROVAL", OTHER: "SELF_APPROVAL" } });
	expect(await call(`/settings/organizations/${org}/approval-policy`, "POST", { approvalsSettingNames: ["APPLICATION_ACCESS"] })).toEqual({ policyBySettingName: { APPLICATION_ACCESS: "ONE_APPROVAL" } });
	await call(`/settings/organizations/${org}/groups`, "PUT", { settingName: "HOME_URL", groupSettings: { analysts: "/workspace/compass" } });
	expect(await call(`/settings/organizations/${org}/groups`, "POST", { groupSettingNames: ["HOME_URL"] })).toEqual({ settings: { HOME_URL: { analysts: "/workspace/compass" } } });
	expect(await call(`/settings/organizations/${org}/settings-v2`, "POST", { settingNames: ["APPLICATION_SETTINGS"] })).toEqual({ settings: [{ type: "applicationSettings", applicationSettings: [{ applicationId: "compass", enabled: true }] }] });
	const batch = await call("/settings/organizations/batch-v2", "POST", { organizationRids: [org, "other"], settingNames: ["APPLICATION_SETTINGS"] });
	expect(batch.settings[org]).toHaveLength(1);
	expect(batch.settings.other).toEqual([]);
	await call(`/settings/organizations/${org}/setting-v2`, "PUT", { type: "contentSecurityPolicyBlocklist", contentSecurityPolicyBlocklist: ["unsafe.example"] });
	await call(`/settings/organizations/${org}/setting-v2`, "PUT", { type: "defaultContentSecurityPolicy", contentSecurityPolicy: { scriptSrc: ["'self'"] } });
	expect(await call("/settings/contentSecurityPolicyBlocklist", "POST", org)).toEqual({ contentSecurityPolicyBlocklist: ["unsafe.example"] });
	expect(await call("/settings/defaultContentSecurityPolicy", "POST", org)).toEqual({ contentSecurityPolicy: { scriptSrc: ["'self'"] } });
});

test("pending changes are stored, scoped and retrieved by rid", async () => {
	const org = crypto.randomUUID();
	const requests = [
		{
			create: `/settings/organizations/${org}/create-pending-application-settings`,
			read: "/settings/get-pending-application-settings",
			field: "pendingApplicationSettings",
			value: { compass: { GA: { type: "enabled", enabled: {} } } },
		},
		{
			create: `/settings/organizations/${org}/create-pending-approval-policy`,
			read: "/settings/get-pending-approval-policy",
			field: "pendingApprovalPolicy",
			value: { approvalPolicy: "ONE_APPROVAL", approvalsSettingName: "APPLICATION_ACCESS" },
		},
		{
			create: `/settings/organizations/${org}/create-pending-organization-setting-v2`,
			read: "/settings/get-pending-organization-setting-v2",
			field: "pendingOrganizationSetting",
			value: { type: "setting", setting: { type: "platformTitle", platformTitle: "Pending" } },
		},
	];
	for (const request of requests) {
		const { field, value } = request;
		const created = await call(request.create, "PUT", { title: "Change", [field]: value });
		const rid = created[`${field}Rid`];
		expect(rid).toStartWith("ri.workspace.main.pending-setting.");
		const read = await call(request.read, "POST", [rid]);
		expect(read.pending).toHaveLength(1);
		expect(read.pending[0]).toMatchObject({ organizationRid: org, request: { [field]: value } });
		expect((await call(request.read, "POST", ["missing"])).pending).toEqual([]);
		await userContext.run({ ...fallbackUser, id: "other-user", isAdmin: false }, async () => {
			expect((await call(request.read, "POST", [rid])).pending).toEqual([]);
			await call(request.create, "PUT", { [field]: value }, 403);
		});
	}
});

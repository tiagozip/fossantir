import { expect, setSystemTime, test } from "bun:test";
import type { Service } from "../router";
import resourcePolicyManager from "../services/resource-policy-manager";
import usage, {
	usageAccountRid,
	usageResolvers,
} from "../services/usage-aggregator";

const call = async (
	service: Service,
	method: string,
	path: string,
	payload: Record<string, unknown> = {},
) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	return { status: response?.status, body: await response?.json() };
};

const rpm = "/resource-policy-manager/api/usage-accounts";
const enrollment =
	"ri.resource-policy-manager..resource-management-enrollment.fossantir";

test("usage table model carries the category lists the analysis page maps over", async () => {
	const { status, body } = await call(
		usage,
		"GET",
		`/usage-aggregator/api/usage/table/model/${enrollment}`,
	);
	expect(status).toBe(200);
	const ids = body.availableCategoriesV2.map((c: { id: string }) => c.id);
	expect(ids).toContain("TRANSFORMS");
	expect(body.usageCategoriesV2).toEqual(body.availableCategoriesV2);
	expect(body.usageAccounts).toEqual([usageAccountRid]);
});

test("billing entity has one invoiced dimension era covering every selectable range", () => {
	setSystemTime(new Date("2026-11-13T12:00:00.000Z"));
	const entity = usageResolvers.billingEntity({ rid: enrollment }) as {
		erasConfiguration: {
			invoicedDimensionEras: {
				startDateInclusive: string;
				endDateInclusive: string;
				invoicedDimensions: { invoicedDimensionId: string; unit: string }[];
			}[];
		};
		usageAccounts: {
			isInternal: boolean;
			permissions: { canEdit: boolean };
		}[];
	};
	setSystemTime();
	const eras = entity.erasConfiguration.invoicedDimensionEras;
	expect(eras.length).toBe(1);
	expect(eras[0].startDateInclusive <= "2020-01-01T00:00:00.000Z").toBe(true);
	expect(eras[0].endDateInclusive >= "2027-12-31T00:00:00.000Z").toBe(true);
	const units = Object.fromEntries(
		eras[0].invoicedDimensions.map((d) => [d.invoicedDimensionId, d.unit]),
	);
	expect(units.FOUNDRY_COMPUTE).toBe("COMPUTE_SECONDS");
	expect(units.FOUNDRY_STORAGE).toBe("GB_MONTHS");
	expect(entity.usageAccounts[0].isInternal).toBe(false);
	expect(entity.usageAccounts[0].permissions.canEdit).toBe(true);
});

test("usage accounts v2 lists the default account and its projects", async () => {
	const enabled = await call(resourcePolicyManager, "GET", `${rpm}/v2/enabled`);
	expect(enabled.body).toBe(true);
	for (const path of [`${rpm}/v2`, `${rpm}/v2/${enrollment}`]) {
		const { body } = await call(resourcePolicyManager, "GET", path);
		expect(body.usageAccountsWithPermissions[0].usageAccount.rid).toBe(
			usageAccountRid,
		);
		expect(body.usageAccountsWithPermissions[0].permissions.canEdit).toBe(true);
	}
	const assigned = await call(
		resourcePolicyManager,
		"GET",
		`${rpm}/v2/currently-assigned-projects/${usageAccountRid}`,
	);
	expect(Array.isArray(assigned.body.projectRids)).toBe(true);
	const missing = await call(
		resourcePolicyManager,
		"GET",
		`${rpm}/v2/currently-assigned-projects/ri.nope`,
	);
	expect(missing.status).toBe(404);
});

test("usage accounts v2 creates, assigns, updates and deletes local accounts", async () => {
	const created = await call(resourcePolicyManager, "POST", `${rpm}/v2`, {
		rid: "ri.resource-policy-manager..usage-account.test",
		displayName: "Test account",
		description: "created in a contract test",
	});
	expect(created.status).toBe(200);
	expect(created.body.usageAccount.rid).toBe(
		"ri.resource-policy-manager..usage-account.test",
	);

	const list = await call(resourcePolicyManager, "GET", `${rpm}/v2`);
	expect(
		list.body.usageAccountsWithPermissions.map(
			(x: { usageAccount: { rid: string } }) => x.usageAccount.rid,
		),
	).toContain("ri.resource-policy-manager..usage-account.test");

	const defaultProjects = await call(
		resourcePolicyManager,
		"GET",
		`${rpm}/v2/currently-assigned-projects/${usageAccountRid}`,
	);
	const projectRid = defaultProjects.body.projectRids[0];
	await call(resourcePolicyManager, "POST", `${rpm}/v2/assign`, {
		projectRid,
		usageAccountRid: "ri.resource-policy-manager..usage-account.test",
	});

	const byProject = await call(
		resourcePolicyManager,
		"GET",
		`${rpm}/v2/project/${encodeURIComponent(projectRid)}`,
	);
	expect(byProject.body.usageAccount.rid).toBe(
		"ri.resource-policy-manager..usage-account.test",
	);

	const updated = await call(
		resourcePolicyManager,
		"PUT",
		`${rpm}/v2/editUsageAccount/ri.resource-policy-manager..usage-account.test`,
		{ displayName: "Renamed account" },
	);
	expect(updated.body.usageAccount.displayName).toBe("Renamed account");

	const blocked = await call(resourcePolicyManager, "POST", `${rpm}/v2/can-be-deleted`, {
		usageAccountRids: ["ri.resource-policy-manager..usage-account.test"],
	});
	expect(
		blocked.body.canBeDeletedByUsageAccountRid["ri.resource-policy-manager..usage-account.test"],
	).toBe(false);
	await call(resourcePolicyManager, "POST", `${rpm}/v2/assign`, { projectRid, usageAccountRid });

	const canDelete = await call(resourcePolicyManager, "POST", `${rpm}/v2/can-be-deleted`, {
		usageAccountRids: [usageAccountRid, "ri.resource-policy-manager..usage-account.test"],
	});
	expect(canDelete.body.canBeDeletedByUsageAccountRid[usageAccountRid]).toBe(false);
	expect(
		canDelete.body.canBeDeletedByUsageAccountRid[
			"ri.resource-policy-manager..usage-account.test"
		],
	).toBe(true);

	await call(resourcePolicyManager, "POST", `${rpm}/v2/assign`, {
		projectRid,
		usageAccountRid: "ri.resource-policy-manager..usage-account.test",
	});
	const deleted = await call(
		resourcePolicyManager,
		"DELETE",
		`${rpm}/v2/ri.resource-policy-manager..usage-account.test`,
	);
	expect(deleted.status).toBe(200);
	const reassigned = await call(
		resourcePolicyManager,
		"GET",
		`${rpm}/v2/project/${encodeURIComponent(projectRid)}`,
	);
	expect(reassigned.body.usageAccount.rid).toBe(usageAccountRid);
});

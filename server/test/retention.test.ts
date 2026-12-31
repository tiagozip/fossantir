import { expect, test } from "bun:test";
import { migrate } from "../db";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, me, resources, transactions } from "../lib/store";

await migrate();
const { approvalResolvers } = await import("../services/approvals");
const {
	dataLifetimeRetentionPoliciesView,
	policies,
	retentionNamespaceRid,
	retentionPoliciesView,
	retentionResolvers,
	sweepRetentionPolicies,
} = await import("../lib/retention");

const reviewer: CurrentUser = {
	id: "00000000-0000-4000-8000-0000000000c4",
	username: "retention-reviewer",
	displayName: "Retention Reviewer",
	email: "retention@example.com",
	isAdmin: true,
};
const as = <T>(user: CurrentUser, run: () => T) => userContext.run(user, run);
const outsider: CurrentUser = {
	id: "00000000-0000-4000-8000-0000000000d5",
	username: "retention-outsider",
	displayName: "Retention Outsider",
	email: "outsider@example.com",
	isAdmin: false,
};

const approvals = approvalResolvers(
	(args) => ({ rid: args.rid, name: "Home" }),
	(id) => ({ __typename: "User", id }),
);

const request = (policy: Record<string, unknown>) =>
	retentionResolvers.createNamespaceRetentionPoliciesChangeRequest({
		namespaceRid: retentionNamespaceRid,
		title: "t",
		description: "d",
		policies: [policy],
	}) as { rid: string; __typename: string };

const approve = (rid: string) =>
	as(reviewer, async () =>
		approvals.reviewApprovalSubRequests({
			rid,
			reviewType: "APPROVE",
			subRequestIdAndVersions: [
				{
					id: ((await approvals.approvalRequest({ rid })) as any).latestVersion
						.subRequests[0].id,
					version: "1",
				},
			],
		}),
	) as any;

const custom = () =>
	(retentionPoliciesView().policies as any[]).filter(
		(entry) => entry.__typename === "RetentionPolicy_Namespace",
	);

const createInput = (name: string) => ({
	name,
	description: "old transactions",
	state: "ACTIVE",
	legacyPolicyMigratedFrom: null,
	policy: {
		dataset: {
			datasetSelectors: [{ all: true }],
			transactionSelectors: [{ isOlderThan: { durationInHours: 48 } }],
			specialBehaviors: [
				{ allowDeletingFromLatestView: { abortOpenTransactions: true } },
			],
		},
	},
});

test("policies view lists system and data lifetime policies", () => {
	const view = retentionPoliciesView() as any;
	expect(view.canEditRetentionPolicies).toBe(true);
	const system = view.policies.filter(
		(entry: any) => entry.__typename === "RetentionPolicy_Legacy",
	);
	expect(system.length).toBeGreaterThan(0);
	for (const entry of system)
		expect(entry.policyOrigin.__typename).toBe(
			"LegacyRetentionPolicyOrigin_Default",
		);

	const lifetime = dataLifetimeRetentionPoliciesView() as any;
	expect(lifetime.__typename).toBe("DataLifetimeRetentionPolicy");
	expect(lifetime.appliedDatasets.datasetRids.length).toBeGreaterThan(0);
	expect(lifetime.lineageAwareRetentionPolicy.__typename).toBe(
		"LineageAwareDataLifetimeRetentionPolicy_Inherited",
	);
});

test("create, update and delete apply only after approval", async () => {
	const before = custom().length;
	const created = request({ create: createInput("purge old") });
	expect(created.__typename).toBe("RetentionPolicyChangeRequest");
	expect(custom().length).toBe(before);

	const pending = await approvals.approvalRequest({ rid: created.rid }) as any;
	const sub = pending.latestVersion.subRequests[0];
	expect(sub.__typename).toBe("RetentionPolicyChangeSubRequest");
	expect(sub.changes[0].__typename).toBe("RetentionPolicyChange_Create");
	expect(sub.changes[0].name).toBe("purge old");
	expect(sub.namespace.rid).toBe(retentionNamespaceRid);

	const own = await approvals.reviewApprovalSubRequests({
		rid: created.rid,
		reviewType: "APPROVE",
		subRequestIdAndVersions: [{ id: sub.id, version: "1" }],
	}) as any;
	expect(own.status).toBe("PENDING_APPROVAL");
	expect(custom().length).toBe(before);

	expect((await approve(created.rid)).status).toBe("APPROVED_AND_COMPLETED");
	const list = custom();
	expect(list.length).toBe(before + 1);
	const made = list.find((entry) => entry.name === "purge old");
	expect(made.state).toBe("ACTIVE");
	expect(made.policy.datasetSelectors[0].__typename).toBe(
		"RetentionDatasetSelector_All",
	);
	expect(made.policy.transactionSelectors[0]).toEqual({
		__typename: "RetentionTransactionSelector_IsOlderThan",
		durationInHours: 48,
	});
	expect(made.policy.specialBehaviors[0].abortOpenTransactions).toBe(true);

	const updated = request({
		update: {
			...createInput("purge older"),
			id: made.id,
			state: "INACTIVE",
		},
	});
	const diff = ((await approvals.approvalRequest({ rid: updated.rid })) as any)
		.latestVersion.subRequests[0].changes[0];
	expect(diff.__typename).toBe("RetentionPolicyChange_Update");
	expect(diff.currentPolicy.name).toBe("purge old");
	await approve(updated.rid);
	const after = custom().find((entry) => entry.id === made.id);
	expect(after.name).toBe("purge older");
	expect(after.state).toBe("INACTIVE");

	const removed = request({ deletePolicyId: made.id });
	expect(custom().some((entry) => entry.id === made.id)).toBe(true);
	await approve(removed.rid);
	expect(custom().some((entry) => entry.id === made.id)).toBe(false);
	expect(policies.some((entry) => entry.id === made.id)).toBe(false);
});

test("approved policies sweep matching old non-latest transactions", async () => {
	const datasetRid = "ri.foundry.main.dataset.retention-test";
	const oldRid = "ri.foundry-catalog.main.transaction.retention-test-old";
	const latestRid = "ri.foundry-catalog.main.transaction.retention-test-latest";
	resources.push({
		rid: datasetRid,
		name: "retention-test",
		type: "dataset",
		parent: retentionNamespaceRid,
		createdBy: me.id,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	});
	branches.push({
		rid: "ri.foundry-catalog.main.branch.retention-test-master",
		datasetRid,
		id: "master",
		parentBranchId: null,
		createdAt: "2026-01-01T00:00:00.000Z",
	});
	transactions.push(
		{
			rid: oldRid,
			datasetRid,
			branchId: "master",
			status: "COMMITTED",
			type: "APPEND",
			startedAt: "2026-01-01T00:00:00.000Z",
			closedAt: "2026-01-01T01:00:00.000Z",
		},
		{
			rid: latestRid,
			datasetRid,
			branchId: "master",
			status: "COMMITTED",
			type: "APPEND",
			startedAt: "2026-01-02T00:00:00.000Z",
			closedAt: "2026-01-02T01:00:00.000Z",
		},
	);
	files.push(
		{
			datasetRid,
			transactionRid: oldRid,
			path: "old.csv",
			sizeBytes: 3,
			content: "old",
		},
		{
			datasetRid,
			transactionRid: latestRid,
			path: "latest.csv",
			sizeBytes: 6,
			content: "latest",
		},
	);

	const created = request({
		create: {
			...createInput("sweep old transaction"),
			policy: {
				dataset: {
					datasetSelectors: [{ inDatasets: { rids: [datasetRid] } }],
					transactionSelectors: [{ isOlderThan: { durationInHours: 24 } }],
					specialBehaviors: [],
				},
			},
		},
	});
	await approve(created.rid);

	const result = sweepRetentionPolicies(new Date("2026-01-04T00:00:00.000Z"));
	expect(result.removedTransactions).toContain(oldRid);
	expect(result.removedTransactions).not.toContain(latestRid);
	expect(transactions.some((transaction) => transaction.rid === oldRid)).toBe(false);
	expect(transactions.some((transaction) => transaction.rid === latestRid)).toBe(true);
	expect(files.some((file) => file.transactionRid === oldRid)).toBe(false);
	expect(files.some((file) => file.transactionRid === latestRid)).toBe(true);
});

test("invalid requests are rejected and closed requests change nothing", () => {
	const before = custom().length;
	expect(
		retentionResolvers.createNamespaceRetentionPoliciesChangeRequest({
			namespaceRid: "ri.compass.main.folder.other",
			policies: [{ create: createInput("x") }],
			title: "t",
		}),
	).toBeNull();
	expect(
		retentionResolvers.createNamespaceRetentionPoliciesChangeRequest({
			namespaceRid: retentionNamespaceRid,
			policies: [{ create: { name: " " } }],
			title: "t",
		}),
	).toBeNull();
	expect(
		retentionResolvers.createNamespaceRetentionPoliciesChangeRequest({
			namespaceRid: retentionNamespaceRid,
			policies: [{ deletePolicyId: "missing" }],
			title: "t",
		}),
	).toBeNull();
	const created = request({ create: createInput("closed") });
	approvals.closeApprovalRequest({ rid: created.rid });
	expect(custom().length).toBe(before);
	expect(me.id).toBeTruthy();
});

const sweepCall = async (
	user: CurrentUser,
	method: string,
	payload: unknown,
) => {
	const { default: service } = await import("../services/fossantir-retention");
	const url = new URL("http://localhost/fossantir/api/retention/sweep");
	return (await as(user, () =>
		service.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload,
		}),
	)) as Response;
};

test("the sweep endpoint supports dry runs and removes expired data for admins only", async () => {
	const datasetRid = "ri.foundry.main.dataset.retention_endpoint";
	const oldRid = "ri.foundry-catalog.main.transaction.retention_endpoint-old";
	const latestRid = "ri.foundry-catalog.main.transaction.retention_endpoint-latest";
	resources.push({
		rid: datasetRid,
		name: "retention_endpoint",
		type: "dataset",
		parent: null,
		createdBy: me.id,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	});
	branches.push({
		id: "master",
		rid: "ri.foundry-catalog.main.branch.retention_endpoint-master",
		datasetRid,
		parentBranchId: null,
		createdAt: "2026-01-01T00:00:00.000Z",
	});
	transactions.push(
		{
			rid: oldRid,
			datasetRid,
			branchId: "master",
			status: "COMMITTED",
			type: "APPEND",
			startedAt: "2026-01-01T00:00:00.000Z",
			closedAt: "2026-01-01T01:00:00.000Z",
		},
		{
			rid: latestRid,
			datasetRid,
			branchId: "master",
			status: "COMMITTED",
			type: "APPEND",
			startedAt: "2026-01-02T00:00:00.000Z",
			closedAt: "2026-01-02T01:00:00.000Z",
		},
	);
	files.push({
		datasetRid,
		transactionRid: oldRid,
		path: "old.csv",
		sizeBytes: 3,
		content: "old",
	});
	await approve(
		request({
			create: {
				...createInput("endpoint sweep"),
				policy: {
					dataset: {
						datasetSelectors: [{ inDatasets: { rids: [datasetRid] } }],
						transactionSelectors: [{ isOlderThan: { durationInHours: 24 } }],
						specialBehaviors: [],
					},
				},
			},
		}).rid,
	);
	const referenceTime = "2026-02-01T00:00:00.000Z";

	expect((await sweepCall(outsider, "POST", { referenceTime })).status).toBe(403);
	expect((await sweepCall(reviewer, "GET", {})).status).toBe(405);
	expect(
		(await sweepCall(reviewer, "POST", { referenceTime: "nonsense" })).status,
	).toBe(400);

	const dry = (await (
		await sweepCall(reviewer, "POST", { referenceTime, dryRun: true })
	).json()) as { dryRun: boolean; removedTransactions: string[] };
	expect(dry.dryRun).toBe(true);
	expect(dry.removedTransactions).toEqual([oldRid]);
	expect(transactions.some((entry) => entry.rid === oldRid)).toBe(true);
	expect(files.some((entry) => entry.transactionRid === oldRid)).toBe(true);

	const real = (await (
		await sweepCall(reviewer, "POST", { referenceTime })
	).json()) as { removedTransactions: string[] };
	expect(real.removedTransactions).toEqual([oldRid]);
	expect(transactions.some((entry) => entry.rid === oldRid)).toBe(false);
	expect(transactions.some((entry) => entry.rid === latestRid)).toBe(true);
	expect(files.some((entry) => entry.transactionRid === oldRid)).toBe(false);

	const again = (await (
		await sweepCall(reviewer, "POST", { referenceTime })
	).json()) as { removedTransactions: string[] };
	expect(again.removedTransactions).toEqual([]);
});

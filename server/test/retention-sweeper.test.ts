import { expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { files, me, resources, transactions, branches } from "../lib/store";
import type { Ctx } from "../router";
import deletionCoordinator from "../services/deletion-coordinator";

await migrate();
const {
	executeRetentionSweep,
	policies,
	retentionSweepIntervalMinutes,
	startRetentionSweeper,
	sweepRetentionPolicies,
} = await import("../lib/retention");

const day = (iso: string) => new Date(iso).toISOString();
const referenceTime = new Date("2026-02-01T00:00:00.000Z");
const totalBytes = () => files.reduce((sum, file) => sum + file.sizeBytes, 0);

const seedDataset = (datasetRid: string, parent: string | null) => {
	resources.push({
		rid: datasetRid,
		name: datasetRid,
		type: "dataset",
		parent,
		createdBy: me.id,
		createdAt: day("2026-01-01T00:00:00.000Z"),
		updatedAt: day("2026-01-01T00:00:00.000Z"),
	});
	branches.push({
		id: "master",
		rid: `${datasetRid}.branch.master`,
		datasetRid,
		parentBranchId: null,
		createdAt: day("2026-01-01T00:00:00.000Z"),
	});
};

const txn = (
	datasetRid: string,
	rid: string,
	status: "COMMITTED" | "OPEN",
	startedAt: string,
) => ({
	rid,
	datasetRid,
	branchId: "master",
	status,
	type: "APPEND" as const,
	startedAt: day(startedAt),
	closedAt: status === "COMMITTED" ? day(startedAt) : null,
});

const file = (datasetRid: string, transactionRid: string, sizeBytes: number) => ({
	datasetRid,
	transactionRid,
	path: `${transactionRid}-${sizeBytes}.csv`,
	sizeBytes,
	content: "x".repeat(sizeBytes),
});

test("interval comes from env and defaults to one hour", () => {
	expect(retentionSweepIntervalMinutes(undefined)).toBe(60);
	expect(retentionSweepIntervalMinutes("15")).toBe(15);
	expect(retentionSweepIntervalMinutes("0")).toBe(0);
	expect(retentionSweepIntervalMinutes("-3")).toBe(0);
	expect(retentionSweepIntervalMinutes("soon")).toBe(0);
});

test("the scheduler is off when disabled and only runs when started", () => {
	expect(startRetentionSweeper({ intervalMinutes: 0 })).toBeUndefined();
	const stop = startRetentionSweeper({ intervalMinutes: 1 });
	expect(typeof stop).toBe("function");
	stop?.();
});

test("dry run reports transactions, files and bytes, real run removes them, second run is a no-op", async () => {
	const datasetRid = "ri.foundry.main.dataset.sweeper-fake-clock";
	const oldCommitted = "ri.foundry-catalog.main.transaction.sweeper-old-committed";
	const oldOpen = "ri.foundry-catalog.main.transaction.sweeper-old-open";
	const latest = "ri.foundry-catalog.main.transaction.sweeper-latest";
	seedDataset(datasetRid, null);
	transactions.push(
		txn(datasetRid, oldCommitted, "COMMITTED", "2026-01-01T00:00:00.000Z"),
		txn(datasetRid, oldOpen, "OPEN", "2026-01-01T06:00:00.000Z"),
		txn(datasetRid, latest, "COMMITTED", "2026-01-20T00:00:00.000Z"),
	);
	files.push(
		file(datasetRid, oldCommitted, 10),
		file(datasetRid, oldCommitted, 5),
		file(datasetRid, oldOpen, 7),
		file(datasetRid, latest, 100),
	);
	policies.push({
		id: "ri.retention.main.policy.sweeper-fake-clock",
		name: "sweeper fake clock",
		description: "",
		state: "ACTIVE",
		legacyPolicyMigratedFrom: null,
		datasetSelectors: [{ inDatasets: { rids: [datasetRid] } }],
		transactionSelectors: [{ isOlderThan: { durationInHours: 24 } }],
		specialBehaviors: [],
		createdAt: day("2026-01-01T00:00:00.000Z"),
		createdBy: me.id,
	});
	const trigger = `test-${crypto.randomUUID()}`;

	const transactionsBefore = transactions.length;
	const filesBefore = files.length;
	const bytesBefore = totalBytes();

	const dry = await executeRetentionSweep({ dryRun: true, referenceTime, trigger });
	expect(dry.removedTransactions).toEqual(
		expect.arrayContaining([oldCommitted, oldOpen]),
	);
	expect(dry.removedTransactions).not.toContain(latest);
	expect(dry.removedFiles).toBeGreaterThanOrEqual(3);
	expect(dry.freedBytes).toBeGreaterThanOrEqual(22);
	expect(transactions.length).toBe(transactionsBefore);
	expect(files.length).toBe(filesBefore);
	expect(totalBytes()).toBe(bytesBefore);
	expect(transactions.find((entry) => entry.rid === oldOpen)?.status).toBe("OPEN");

	const real = await executeRetentionSweep({ referenceTime, trigger });
	expect(real.removedTransactions).toEqual(dry.removedTransactions);
	expect(real.removedFiles).toBe(dry.removedFiles);
	expect(real.freedBytes).toBe(dry.freedBytes);
	expect(transactions.length).toBe(transactionsBefore - 2);
	expect(files.length).toBe(filesBefore - dry.removedFiles);
	expect(totalBytes()).toBe(bytesBefore - real.freedBytes);
	expect(transactions.some((entry) => entry.rid === latest)).toBe(true);
	expect(transactions.some((entry) => entry.rid === oldCommitted)).toBe(false);
	expect(files.some((entry) => entry.transactionRid === latest)).toBe(true);

	const again = sweepRetentionPolicies(referenceTime);
	expect(again.removedTransactions).not.toContain(oldCommitted);
	expect(again.removedTransactions).not.toContain(oldOpen);
	expect(again.removedTransactions).not.toContain(latest);
	expect(
		files.filter((entry) => entry.datasetRid === datasetRid).length,
	).toBe(1);

	const rows = await pg`select detail from audit_log
		where action = 'retention.sweep' and detail->>'trigger' = ${trigger}
		order by id`;
	expect(rows.length).toBe(2);
	expect(rows[0].detail.dryRun).toBe(true);
	expect(rows[1].detail.dryRun).toBe(false);
	expect(rows[1].detail.bytes).toBe(real.freedBytes);
});

test("deletion context start marks, removes and reports counts and bytes freed", async () => {
	const projectRid = "ri.compass.main.project.sweeper-deletion";
	const datasetRid = "ri.foundry.main.dataset.sweeper-deletion";
	resources.push({
		rid: projectRid,
		name: "sweeper deletion",
		type: "compass-project",
		parent: null,
		createdBy: me.id,
		createdAt: day("2026-01-01T00:00:00.000Z"),
		updatedAt: day("2026-01-01T00:00:00.000Z"),
	} as (typeof resources)[number]);
	seedDataset(datasetRid, projectRid);
	const headRid = "ri.foundry-catalog.main.transaction.sweeper-deletion-head";
	const oldRid = "ri.foundry-catalog.main.transaction.sweeper-deletion-old";
	transactions.push(
		txn(datasetRid, oldRid, "COMMITTED", "2026-01-01T00:00:00.000Z"),
		txn(datasetRid, headRid, "COMMITTED", "2026-01-02T00:00:00.000Z"),
	);
	files.push(file(datasetRid, oldRid, 40), file(datasetRid, headRid, 60));

	const call = async (method: string, path: string, body?: unknown) => {
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path: url.pathname,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => body ?? {},
		};
		const res = await deletionCoordinator.handle(ctx);
		if (!res) throw new Error(`no response for ${method} ${path}`);
		return res;
	};

	const created = (await (
		await call("POST", "/deletion-coordinator/api/deletion-contexts", {
			seed: { type: "project", project: projectRid },
			name: "sweeper deletion",
		})
	).json()) as { rid: string; status: string };
	expect(created.status).toBe("WAITING_FOR_APPROVAL");

	const before = (await (
		await call(
			"GET",
			`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/status`,
		)
	).json()) as { status: string; counts: Record<string, number>; bytesFreed: number };
	expect(before.status).toBe("WAITING_FOR_APPROVAL");
	expect(before.counts).toEqual({ resources: 0, transactions: 0, files: 0 });
	expect(before.bytesFreed).toBe(0);

	const started = await call(
		"POST",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/start`,
	);
	expect(started.status).toBe(200);

	const after = (await (
		await call(
			"GET",
			`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/status`,
		)
	).json()) as {
		status: string;
		counts: Record<string, number>;
		bytesFreed: number;
		startedAt: string;
		completedAt: string;
	};
	expect(after.status).toBe("COMPLETE");
	expect(after.counts).toEqual({ resources: 2, transactions: 2, files: 2 });
	expect(after.bytesFreed).toBe(100);
	expect(after.completedAt >= after.startedAt).toBe(true);
	expect(resources.some((entry) => entry.rid === projectRid)).toBe(false);
	expect(resources.some((entry) => entry.rid === datasetRid)).toBe(false);
	expect(files.some((entry) => entry.datasetRid === datasetRid)).toBe(false);
	expect(transactions.some((entry) => entry.datasetRid === datasetRid)).toBe(false);

	const again = await call(
		"POST",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/start`,
	);
	expect(again.status).toBe(409);
	expect(
		(
			await (
				await call(
					"GET",
					`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/status`,
				)
			).json()
		).bytesFreed,
	).toBe(100);

	const missing = await call(
		"GET",
		"/deletion-coordinator/api/deletion-contexts/ri.deletion-coordinator.main.deletion-context.missing/status",
	);
	expect(missing.status).toBe(404);
});

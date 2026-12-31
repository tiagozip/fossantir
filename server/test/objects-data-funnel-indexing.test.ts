import { expect, test } from "bun:test";
import {
	branches,
	files,
	notifyTransactionCommit,
	objectTypeDefs,
	type Resource,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import funnel, { settleIndexing } from "../services/objects-data-funnel";

const call = async (path: string, data?: unknown, method = "POST") => {
	const url = new URL(`http://localhost/objects-data-funnel/api${path}`);
	const response = await funnel.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	return { status: response?.status, body: await response?.json() };
};

const suffix = () => crypto.randomUUID().slice(0, 8);

const register = (
	id: string,
	fields: { name: string; type: string; nullable: boolean }[],
	primaryKey = "id",
) => {
	const datasetRid = `ri.foundry.main.dataset.${id}`;
	const rid = `ri.ontology.main.object-type.${id}`;
	const ts = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name: id,
		type: "dataset",
		parent: "ri.compass.main.folder.datasets",
		createdBy: "test",
		createdAt: ts,
		updatedAt: ts,
		description: "",
	} as unknown as Resource);
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${id}`,
		datasetRid,
		parentBranchId: null,
		createdAt: ts,
	});
	schemas.push({ datasetRid, branchId: "master", fields });
	objectTypeDefs.push({
		id,
		rid,
		datasetRid,
		primaryKey,
		titleProperty: null,
		displayName: id,
		pluralDisplayName: id,
		properties: fields,
	});
	return { datasetRid, rid };
};

const commit = (
	datasetRid: string,
	type: "SNAPSHOT" | "APPEND",
	csv: string,
) => {
	const txn = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	const ts = new Date().toISOString();
	transactions.push({
		rid: txn,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type,
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: `${txn}.csv`,
		datasetRid,
		transactionRid: txn,
		sizeBytes: csv.length,
		content: csv,
	});
	notifyTransactionCommit(datasetRid);
	return txn;
};

const fields = [
	{ name: "id", type: "STRING", nullable: false },
	{ name: "qty", type: "INTEGER", nullable: true },
];

test("indexes a backing dataset with an error sample, then incrementally", async () => {
	const { datasetRid, rid } = register(`funnel_${suffix()}`, fields);
	const statusOf = async () =>
		(await call("/status/object-type", { objectTypes: [{ rid }] })).body
			.statuses[0];

	expect((await statusOf()).state).toBe("NOT_STARTED");

	const first = commit(
		datasetRid,
		"SNAPSHOT",
		"id,qty\na,1\nb,2\na,3\n,4\nc,x\nd,5\n",
	);
	await settleIndexing();
	const status = await statusOf();
	expect(status.state).toBe("ACTIVE");
	expect(status.rowsRead).toBe(6);
	expect(status.objectsIndexed).toBe(3);
	expect(status.lastIndexedTransaction).toBe(first);
	expect(status.lastRun.mode).toBe("full");
	expect(status.errorCounts).toEqual({
		DUPLICATE_PRIMARY_KEY: 1,
		NULL_PRIMARY_KEY: 1,
		TYPE_COERCION_FAILURE: 1,
	});
	expect(
		status.errorSample.map((error: { kind: string }) => error.kind).sort(),
	).toEqual([
		"DUPLICATE_PRIMARY_KEY",
		"NULL_PRIMARY_KEY",
		"TYPE_COERCION_FAILURE",
	]);
	expect(
		status.errorSample.find(
			(error: { kind: string }) => error.kind === "DUPLICATE_PRIMARY_KEY",
		).primaryKey,
	).toBe("a");

	const second = commit(datasetRid, "APPEND", "id,qty\ne,6\nb,2\nf,7\n");
	await settleIndexing();
	const after = await statusOf();
	expect(after.lastIndexedTransaction).toBe(second);
	expect(after.lastRun.mode).toBe("incremental");
	expect(after.lastRun.rowsRead).toBe(3);
	expect(after.lastRun.added).toBe(2);
	expect(after.lastRun.failed).toBe(1);
	expect(after.objectsIndexed).toBe(5);
	expect(after.errorCounts.DUPLICATE_PRIMARY_KEY).toBe(2);

	const reindexed = (
		await call("/indexing/reindex", { objectTypes: [{ rid }] })
	).body.statuses[0];
	expect(reindexed.lastRun.mode).toBe("full");
	expect(reindexed.lastRun.unchanged).toBe(5);
	expect(reindexed.lastRun.added).toBe(0);
	expect(reindexed.objectsIndexed).toBe(5);

	const replayed = (
		await call("/indexing/replay", { objectTypes: [{ rid }] })
	).body.statuses[0];
	expect(replayed.lastRun.trigger).toBe("replay");
	expect(replayed.lastRun.added).toBe(5);
	expect(replayed.state).toBe("ACTIVE");

	const snapshot = commit(datasetRid, "SNAPSHOT", "id,qty\ne,6\nz,9\n");
	await settleIndexing();
	const rebuilt = await statusOf();
	expect(rebuilt.lastIndexedTransaction).toBe(snapshot);
	expect(rebuilt.lastRun.mode).toBe("full");
	expect(rebuilt.lastRun.added).toBe(1);
	expect(rebuilt.lastRun.unchanged).toBe(1);
	expect(rebuilt.lastRun.deleted).toBe(4);
	expect(rebuilt.objectsIndexed).toBe(2);
});

test("fails when the primary key column is missing from the dataset", async () => {
	const { rid } = register(
		`funnel_${suffix()}`,
		[{ name: "other", type: "STRING", nullable: true }],
		"id",
	);
	const { body } = await call("/indexing/reindex", {
		objectTypes: [{ rid }],
	});
	expect(body.statuses[0].state).toBe("FAILED");
	expect(body.statuses[0].failure).toContain("primary key");
});

test("keeps the snapshot and policy endpoints working", async () => {
	const { rid } = register(`funnel_${suffix()}`, fields);
	const { body } = await call(
		"/view/snapshot",
		{ objectTypes: [{ rid }] },
		"PUT",
	);
	expect(typeof body.snapshotId).toBe("string");
	expect(
		(await call("/view/policiesV3", { snapshotId: body.snapshotId })).body,
	).toEqual({ policies: [] });
	expect(
		(await call("/status/object-type", { objectTypes: [{ rid: "nope" }] }))
			.status,
	).toBe(404);
});

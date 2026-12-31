import { expect, test } from "bun:test";
import { branches, files, resources, transactions } from "../lib/store";
import type { Ctx } from "../router";
import syncService from "./sync-service";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await syncService.handle({
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload ?? {},
	} satisfies Ctx);
	expect(response).toBeDefined();
	return response!;
};

const readJson = async (method: string, path: string, payload?: unknown) => {
	const response = await call(method, path, payload);
	return { response, data: await response.json() };
};

const datasetPair = () => {
	const suffix = crypto.randomUUID();
	const source = `ri.foundry.main.dataset.sync-source-${suffix}`;
	const output = `ri.foundry.main.dataset.sync-output-${suffix}`;
	const transactionRid = `ri.foundry.main.transaction.sync-${suffix}`;
	const timestamp = new Date().toISOString();
	resources.push(
		{
			rid: source,
			name: `sync source ${suffix}`,
			type: "dataset",
			parent: "ri.compass.main.folder.datasets",
			createdBy: "test",
			createdAt: timestamp,
			updatedAt: timestamp,
		},
		{
			rid: output,
			name: `sync output ${suffix}`,
			type: "dataset",
			parent: "ri.compass.main.folder.datasets",
			createdBy: "test",
			createdAt: timestamp,
			updatedAt: timestamp,
		},
	);
	branches.push(
		{
			id: "master",
			rid: `ri.foundry.main.branch.source-${suffix}`,
			datasetRid: source,
			parentBranchId: null,
			createdAt: timestamp,
		},
		{
			id: "master",
			rid: `ri.foundry.main.branch.output-${suffix}`,
			datasetRid: output,
			parentBranchId: null,
			createdAt: timestamp,
		},
	);
	transactions.push({
		rid: transactionRid,
		datasetRid: source,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: timestamp,
		closedAt: timestamp,
	});
	files.push({
		datasetRid: source,
		transactionRid,
		path: "data.csv",
		sizeBytes: 12,
		content: "id,name\n1,a\n",
	});
	return { source, output, transactionRid };
};

test("sync runner records a successful job and copies visible files to the output dataset", async () => {
	const { source, output, transactionRid } = datasetPair();
	const path = `/foundry-sync/api/sync2/dataset/${encodeURIComponent(source)}/branch/master/target/demo-target/sync`;
	const created = await readJson("PUT", path, {
		syncSpec: { syncType: "REST" },
		outputRid: output,
	});
	expect(created.response.status).toBe(200);
	expect(created.data.syncState.outputRid).toBe(output);

	const run = await readJson(
		"POST",
		`/foundry-sync/api/runner/dataset/${encodeURIComponent(source)}/branch/master/target/demo-target/run`,
	);
	expect(run.response.status).toBe(200);
	expect(run.data.status).toBe("SUCCESS");
	expect(run.data.transactionRange.endTransactionRid).toBe(transactionRid);
	expect(run.data.outputTransactionRid).toBeString();

	const outputFile = files.find(
		(file) =>
			file.datasetRid === output &&
			file.transactionRid === run.data.outputTransactionRid &&
			file.path === "data.csv",
	);
	expect(outputFile?.content).toBe("id,name\n1,a\n");

	const sync = await readJson(
		"GET",
		`/foundry-sync/api/sync2/output/${encodeURIComponent(output)}/info`,
	);
	expect(sync.response.status).toBe(200);
	expect(sync.data.syncState.lastSuccessfulSync.jobRid).toBe(run.data.jobRid);
});

test("targets advertise a lime (elasticsearch) sync target", async () => {
	const { data } = await readJson("GET", "/foundry-sync/api/targets/info");
	const lime = data.find(
		(target: { targetType: string }) => target.targetType === "lime",
	);
	expect(lime).toBeDefined();
	expect(lime.targetName).toBe("lime-target");
	expect(lime.targetDisplayName).toBe("Lime");
});

test("lime syncs carry the syncType and stableIndexName configurations the panel reads", async () => {
	const { data } = await readJson(
		"GET",
		"/foundry-sync/api/sync2/dataset/ri.foundry.main.dataset.airports/syncs",
	);
	const lime = data.find(
		(sync: { syncKey: { targetName: string } }) =>
			sync.syncKey.targetName === "lime-target",
	);
	expect(lime).toBeDefined();
	const configurations = lime.syncState.syncProperties.syncSpec.configurations;
	expect(configurations.syncType).toBe("lime");
	expect(configurations.stableIndexName).toBe(
		"ri.foundry-sync-lime.main.index.airports-master",
	);
});

test("idle syncs report a last successful job so the panel leaves the UNKNOWN spinner", async () => {
	const { data } = await readJson(
		"GET",
		"/foundry-sync/api/sync2/dataset/ri.foundry.main.dataset.airports/syncs",
	);
	expect(data.length).toBeGreaterThanOrEqual(2);
	for (const sync of data) {
		expect(sync.syncState.status).toBe("IDLE");
		expect(sync.syncState.lastSync.status).toBe("SUCCESS");
		expect(sync.syncState.lastSuccessfulSync.syncRecord.tableName).toBeString();
		expect(sync.syncState.lastSuccessfulSync.transactionRange.endTransactionRid).toBe(
			"ri.foundry-catalog.main.transaction.airports-1",
		);
		expect(
			sync.syncState.lastSuccessfulSync.stopTime >= sync.syncState.lastSync.stopTime,
		).toBeTrue();
	}
});

test("created lime syncs are normalized with configurations and a run records a table name", async () => {
	const { source } = datasetPair();
	const path = `/foundry-sync/api/sync2/dataset/${encodeURIComponent(source)}/branch/master/target/lime-target/sync`;
	const created = await readJson("PUT", path, { autoSync: true, syncSpec: {} });
	const configurations =
		created.data.syncState.syncProperties.syncSpec.configurations;
	expect(configurations.targetName).toBe("lime-target");
	expect(configurations.syncType).toBe("lime");
	expect(configurations.stableIndexName).toStartWith(
		"ri.foundry-sync-lime.main.index.",
	);

	const run = await readJson(
		"POST",
		`/foundry-sync/api/runner/dataset/${encodeURIComponent(source)}/branch/master/target/lime-target/run`,
	);
	expect(run.data.syncRecord.tableName).toBe(configurations.stableIndexName);
});

test("sync runner validates datasets, branches and sync configuration", async () => {
	const missingDataset = await call(
		"POST",
		"/foundry-sync/api/runner/dataset/ri.foundry.main.dataset.missing/branch/master/target/demo-target/run",
	);
	expect(missingDataset.status).toBe(404);

	const { source } = datasetPair();
	const missingSync = await call(
		"POST",
		`/foundry-sync/api/runner/dataset/${encodeURIComponent(source)}/branch/master/target/missing/run`,
	);
	expect(missingSync.status).toBe(404);
});

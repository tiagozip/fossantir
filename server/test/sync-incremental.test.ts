import { afterAll, expect, test } from "bun:test";
import { branches, files, resources, transactions } from "../lib/store";
import type { Ctx } from "../router";
import syncService, { setSyncClock, tickSyncs } from "../services/sync-service";

let clockMs = Date.parse("2026-01-01T00:00:00.000Z");
setSyncClock(() => clockMs);
afterAll(() => setSyncClock(() => Date.now()));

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
	return response as Response;
};

const readJson = async (method: string, path: string, payload?: unknown) => {
	const response = await call(method, path, payload);
	return { response, data: await response.json() };
};

const addDataset = (rid: string) => {
	const timestamp = new Date(clockMs).toISOString();
	resources.push({
		rid,
		name: rid,
		type: "dataset",
		parent: "ri.compass.main.folder.datasets",
		createdBy: "test",
		createdAt: timestamp,
		updatedAt: timestamp,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: timestamp,
	});
};

const commit = (
	datasetRid: string,
	type: "APPEND" | "SNAPSHOT",
	fileName: string,
	content: string,
) => {
	const rid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	const timestamp = new Date(clockMs).toISOString();
	transactions.push({
		rid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type,
		startedAt: timestamp,
		closedAt: timestamp,
	});
	files.push({
		datasetRid,
		transactionRid: rid,
		path: fileName,
		sizeBytes: content.length,
		content,
	});
	return rid;
};

const setup = () => {
	const id = crypto.randomUUID();
	const source = `ri.foundry.main.dataset.inc-source-${id}`;
	const output = `ri.foundry.main.dataset.inc-output-${id}`;
	addDataset(source);
	addDataset(output);
	const base = `/foundry-sync/api/sync2/dataset/${encodeURIComponent(source)}/branch/master/target/demo-target`;
	const runner = `/foundry-sync/api/runner/dataset/${encodeURIComponent(source)}/branch/master/target/demo-target`;
	return { source, output, sync: `${base}/sync`, run: `${runner}/run`, jobs: `${runner}/jobs` };
};

const outputFiles = (output: string) =>
	files.filter((file) => file.datasetRid === output).map((file) => file.path);

test("incremental sync copies only transactions after the watermark", async () => {
	const { source, output, sync, run, jobs } = setup();
	const first = commit(source, "SNAPSHOT", "a.csv", "id\n1\n2\n");
	const second = commit(source, "APPEND", "b.csv", "id\n3\n");
	await call("PUT", sync, { mode: "INCREMENTAL", outputRid: output });

	const one = await readJson("POST", run);
	expect(one.data.status).toBe("SUCCESS");
	expect(one.data.mode).toBe("INCREMENTAL");
	expect(one.data.filesCopied).toBe(2);
	expect(one.data.rowsCopied).toBe(3);
	expect(one.data.bytesCopied).toBe(12);
	expect(one.data.transactionRange.endTransactionRid).toBe(second);
	expect(outputFiles(output).sort()).toEqual(["a.csv", "b.csv"]);

	const idle = await readJson("POST", run);
	expect(idle.data.filesCopied).toBe(0);
	expect(idle.data.outputTransactionRid).toBeNull();

	const third = commit(source, "APPEND", "c.csv", "id\n4\n5\n");
	const two = await readJson("POST", run);
	expect(two.data.filesCopied).toBe(1);
	expect(two.data.rowsCopied).toBe(2);
	expect(two.data.transactionRange.startTransactionRid).toBe(third);
	expect(outputFiles(output).sort()).toEqual(["a.csv", "b.csv", "c.csv"]);
	const appended = transactions.find(
		(transaction) => transaction.rid === two.data.outputTransactionRid,
	);
	expect(appended?.type).toBe("APPEND");
	expect(first).not.toBe(second);

	const history = await readJson("GET", jobs);
	expect(history.data.length).toBe(3);
});

test("a new source snapshot makes the next incremental run a snapshot", async () => {
	const { source, output, sync, run } = setup();
	commit(source, "SNAPSHOT", "a.csv", "id\n1\n");
	await call("PUT", sync, { mode: "INCREMENTAL", outputRid: output });
	await call("POST", run);
	clockMs += 1000;
	commit(source, "SNAPSHOT", "z.csv", "id\n9\n");
	const job = await readJson("POST", run);
	expect(job.data.filesCopied).toBe(1);
	const written = transactions.find(
		(transaction) => transaction.rid === job.data.outputTransactionRid,
	);
	expect(written?.type).toBe("SNAPSHOT");
});

test("snapshot mode still copies everything visible each run", async () => {
	const { source, output, sync, run } = setup();
	commit(source, "SNAPSHOT", "a.csv", "id\n1\n");
	await call("PUT", sync, { outputRid: output });
	await call("POST", run);
	const second = await readJson("POST", run);
	expect(second.data.mode).toBe("SNAPSHOT");
	expect(second.data.filesCopied).toBe(1);
});

test("a failing target is retried with exponential backoff and then gives up", async () => {
	const { source, sync, run, jobs } = setup();
	const missing = `ri.foundry.main.dataset.inc-missing-${crypto.randomUUID()}`;
	commit(source, "SNAPSHOT", "a.csv", "id\n1\n");
	await call("PUT", sync, {
		mode: "INCREMENTAL",
		outputRid: missing,
		retry: { maxAttempts: 3, initialDelayMs: 1000, maxDelayMs: 60000 },
	});

	const failed = await readJson("POST", run);
	expect(failed.data.status).toBe("FAILURE");
	expect(failed.data.attempt).toBe(1);
	expect(failed.data.errorMessage).toContain("does not exist");
	expect(failed.data.syncRecord.error.message).toContain(missing);

	expect((await tickSyncs()).length).toBe(0);
	clockMs += 999;
	expect((await tickSyncs()).length).toBe(0);
	clockMs += 1;
	const retryOne = (await tickSyncs()).filter((job) => job.datasetRid === source);
	expect(retryOne.length).toBe(1);
	expect(retryOne[0].attempt).toBe(2);
	expect(retryOne[0].trigger).toBe("RETRY");
	expect(retryOne[0].status).toBe("FAILURE");

	clockMs += 1999;
	expect((await tickSyncs()).filter((job) => job.datasetRid === source)).toEqual([]);
	clockMs += 1;
	const retryTwo = (await tickSyncs()).filter((job) => job.datasetRid === source);
	expect(retryTwo[0].attempt).toBe(3);

	clockMs += 3600000;
	expect((await tickSyncs()).filter((job) => job.datasetRid === source)).toEqual([]);

	const history = await readJson("GET", jobs);
	expect(history.data.length).toBe(3);
	expect(
		history.data.every((job: { status: string }) => job.status === "FAILURE"),
	).toBeTrue();
});

test("a retry succeeds once the target appears and resets the attempt count", async () => {
	const { source, sync, run } = setup();
	const late = `ri.foundry.main.dataset.inc-late-${crypto.randomUUID()}`;
	commit(source, "SNAPSHOT", "a.csv", "id\n1\n");
	await call("PUT", sync, {
		mode: "INCREMENTAL",
		outputRid: late,
		retry: { maxAttempts: 4, initialDelayMs: 500 },
	});
	expect((await readJson("POST", run)).data.status).toBe("FAILURE");
	addDataset(late);
	clockMs += 500;
	const retried = (await tickSyncs()).filter((job) => job.datasetRid === source);
	expect(retried[0].status).toBe("SUCCESS");
	expect(retried[0].attempt).toBe(2);
	expect(retried[0].filesCopied).toBe(1);
	expect(outputFiles(late)).toEqual(["a.csv"]);
	const next = await readJson("POST", run);
	expect(next.data.attempt).toBe(1);
});

test("scheduled runs fire on the interval and paused syncs do not run", async () => {
	const { source, output, sync, jobs } = setup();
	commit(source, "SNAPSHOT", "a.csv", "id\n1\n");
	const put = await readJson("PUT", sync, {
		mode: "INCREMENTAL",
		outputRid: output,
		schedule: { intervalSeconds: 60 },
	});
	expect(put.data.syncState.nextRunAt).toBe(
		new Date(clockMs + 60000).toISOString(),
	);
	const mine = async () =>
		(await tickSyncs()).filter((job) => job.datasetRid === source);

	clockMs += 59000;
	expect(await mine()).toEqual([]);
	clockMs += 1000;
	const fired = await mine();
	expect(fired.length).toBe(1);
	expect(fired[0].trigger).toBe("SCHEDULE");
	expect(fired[0].filesCopied).toBe(1);

	const paused = await readJson("POST", `${sync}/pause`);
	expect(paused.data.syncState.paused).toBeTrue();
	commit(source, "APPEND", "b.csv", "id\n2\n");
	clockMs += 600000;
	expect(await mine()).toEqual([]);
	expect(outputFiles(output)).toEqual(["a.csv"]);

	const resumed = await readJson("POST", `${sync}/resume`);
	expect(resumed.data.syncState.paused).toBeFalse();
	expect(await mine()).toEqual([]);
	clockMs += 60000;
	const after = await mine();
	expect(after.length).toBe(1);
	expect(after[0].filesCopied).toBe(1);
	expect(outputFiles(output).sort()).toEqual(["a.csv", "b.csv"]);

	const history = await readJson("GET", jobs);
	expect(history.data.length).toBe(2);
	expect(history.data[0].durationMs).toBeNumber();
});

test("cron schedules compute the next run in the given time zone", async () => {
	const { source, sync } = setup();
	commit(source, "SNAPSHOT", "a.csv", "id\n1\n");
	const put = await readJson("PUT", sync, {
		schedule: { cronExpression: "0 0 3 * * ?", timeZone: "UTC" },
	});
	expect(put.data.syncState.nextRunAt).toBe("2026-01-01T03:00:00.000Z");
	const bad = await call("PUT", sync, { schedule: { cronExpression: "nope" } });
	expect(bad.status).toBe(400);
	const badMode = await call("PUT", sync, { mode: "WEIRD" });
	expect(badMode.status).toBe(400);
});

test("a second run of the same sync is rejected while one is in flight", async () => {
	const { source, output, sync, run } = setup();
	commit(source, "SNAPSHOT", "a.csv", "id\n1\n");
	await call("PUT", sync, { outputRid: output });
	const [one, two] = await Promise.all([call("POST", run), call("POST", run)]);
	const statuses = [one.status, two.status].sort();
	expect(statuses).toEqual([200, 409]);
	const rejected = one.status === 409 ? one : two;
	expect((await rejected.json()).errorName).toBe("SyncService:SyncAlreadyRunning");
	expect((await call("POST", run)).status).toBe(200);
});

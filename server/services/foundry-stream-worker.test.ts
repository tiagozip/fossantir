import { expect, test } from "bun:test";
import { transactions } from "../lib/store";
import streamWorker, { flinkUi } from "./foundry-stream-worker";

const callApi = async (path: string, method = "GET", payload: unknown = {}) => {
	const url = new URL(`http://localhost/stream-worker/api${path}`);
	const response = await streamWorker.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const callFlinkUi = async (path: string, method = "GET") => {
	const url = new URL(`http://localhost/stream-worker/flink-ui${path}`);
	const response = await flinkUi.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => ({}),
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("StreamWorkerService cluster summaries, diagnostics and Flink UI", async () => {
	const listRes = await callApi("");
	expect(listRes.status).toBe(200);
	const listBody = (await listRes.json()) as {
		values: { runRid: string; pods: string[] }[];
		nextPageToken: null;
	};
	expect(Array.isArray(listBody.values)).toBe(true);
	expect(listBody.values.length).toBeGreaterThan(0);
	expect(listBody.nextPageToken).toBeNull();

	const runRid = "ri.foundry.main.job.flights-seed";
	const summaryRes = await callApi(`/stream-worker/${runRid}/summary`);
	expect(summaryRes.status).toBe(200);
	const summary = (await summaryRes.json()) as {
		runRid: string;
		datasetRid: string;
		pods: string[];
	};
	expect(summary.runRid).toBe(runRid);
	expect(summary.datasetRid).toBe("ri.foundry.main.dataset.flights");
	expect(summary.pods.length).toBe(2);

	const podName = summary.pods[1];
	for (const kind of ["threaddump", "heaphistogram", "heapdump"] as const) {
		const res = await callApi(`/stream-worker/${runRid}/${podName}/${kind}`);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/octet-stream");
		const bytes = new Uint8Array(await res.arrayBuffer());
		expect(bytes.byteLength).toBeGreaterThan(0);
	}

	const jfrRes = await callApi(
		`/stream-worker/${runRid}/${podName}/jfr?durationMillis=2500&settings=profile`,
	);
	expect(jfrRes.status).toBe(200);
	expect(jfrRes.headers.get("content-type")).toBe("application/octet-stream");
	expect(await jfrRes.text()).toContain("profile:2500");

	const badJfrRes = await callApi(
		`/stream-worker/${runRid}/${podName}/jfr?durationMillis=-5`,
	);
	expect(badJfrRes.status).toBe(400);

	const uiRes = await callFlinkUi(`/${runRid}/`);
	expect(uiRes.status).toBe(200);
	const uiBody = (await uiRes.json()) as { jobRid: string; datasetRid: string };
	expect(uiBody.jobRid).toBe(runRid);
	expect(uiBody.datasetRid).toBe("ri.foundry.main.dataset.flights");

	const missingRes = await callApi(
		"/stream-worker/ri.stream-worker.main.worker.missing/summary",
	);
	expect(missingRes.status).toBe(404);
	expect(((await missingRes.json()) as { errorName: string }).errorName).toBe(
		"StreamWorker:WorkerNotFound",
	);
});

test("StreamWorkerService hanging transactions and logic dependencies", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const cleanRes = await callApi(
		`/stream-worker/datasets/${datasetRid}/branches/master/job/transactions/hanging`,
	);
	expect(cleanRes.status).toBe(200);
	const cleanBody = (await cleanRes.json()) as {
		hangingTransactions: unknown[];
		hangingTransactionsByDatasetRid: Record<
			string,
			{ metadata: { hangingTransactions: unknown[] } }
		>;
	};
	expect(cleanBody.hangingTransactions).toEqual([]);
	expect(
		cleanBody.hangingTransactionsByDatasetRid[datasetRid].metadata
			.hangingTransactions,
	).toEqual([]);

	const openTxn = {
		rid: "ri.foundry.main.transaction.hanging-test",
		datasetRid,
		branchId: "master",
		type: "APPEND" as const,
		status: "OPEN" as const,
		startedAt: "2026-03-01T00:00:00.000Z",
	};
	transactions.push(openTxn);
	try {
		const hangingRes = await callApi(
			`/stream-worker/datasets/${datasetRid}/branches/master/job/transactions/hanging`,
		);
		expect(hangingRes.status).toBe(200);
		const hangingBody = (await hangingRes.json()) as {
			hangingTransactions: { transactionRid: string }[];
			hangingTransactionsByDatasetRid: Record<
				string,
				{ metadata: { hangingTransactions: { transactionRid: string }[] } }
			>;
		};
		expect(hangingBody.hangingTransactions.length).toBe(1);
		expect(hangingBody.hangingTransactions[0].transactionRid).toBe(openTxn.rid);
		expect(
			hangingBody.hangingTransactionsByDatasetRid[datasetRid].metadata
				.hangingTransactions.length,
		).toBe(1);
	} finally {
		const idx = transactions.indexOf(openTxn);
		if (idx >= 0) transactions.splice(idx, 1);
	}

	const defaultLogicRes = await callApi(
		`/stream-worker/${datasetRid}/branches/master/getLogicDependency`,
	);
	expect(defaultLogicRes.status).toBe(200);
	expect(
		((await defaultLogicRes.json()) as { logicVersion: string }).logicVersion,
	).toBe("0.0.0");

	const updateRes = await callApi(
		"/stream-worker/updateLogicDependencies",
		"POST",
		{
			datasetRid,
			branch: "master",
			logicVersion: "1.2.0",
			jobProfile: " compute-medium ",
			inMem: true,
			dependencies: ["ri.foundry.main.dataset.airports"],
		},
	);
	expect(updateRes.status).toBe(200);

	const updatedLogicRes = await callApi(
		`/stream-worker/${datasetRid}/branches/master/getLogicDependency`,
	);
	expect(updatedLogicRes.status).toBe(200);
	const updatedLogic = (await updatedLogicRes.json()) as {
		logicVersion: string;
		inMem: boolean;
		dependencies: string[];
	};
	expect(updatedLogic.logicVersion).toBe("1.2.0");
	expect(updatedLogic.inMem).toBe(true);
	expect(updatedLogic.dependencies).toEqual([
		"ri.foundry.main.dataset.airports",
	]);
});

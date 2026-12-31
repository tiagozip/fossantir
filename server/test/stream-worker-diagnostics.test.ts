import { expect, test } from "bun:test";
import { pg } from "../db";
import { files, flush, resources, transactions } from "../lib/store";
import service from "../services/foundry-stream-worker";

const call = async (path: string) => {
	const url = new URL(`http://localhost/stream-worker/api${path}`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	if (!response) throw new Error(`unhandled GET ${path}`);
	return response;
};

test("worker diagnostics require a persisted run and expose its identity", async () => {
	const name = `diagnostic-${crypto.randomUUID()}`;
	const datasetRid = `ri.foundry.main.dataset.${name}`;
	const runRid = `ri.foundry.main.job.${name}-seed`;
	const podName = `stream-worker-${name}-seed-0`;
	const timestamp = new Date().toISOString();
	resources.push({ rid: datasetRid, name, type: "dataset", parent: null, createdBy: "test", createdAt: timestamp, updatedAt: timestamp });
	const transactionRid = `ri.foundry.main.transaction.${name}`;
	transactions.push({ rid: transactionRid, datasetRid, branchId: "master", type: "SNAPSHOT", status: "COMMITTED", startedAt: timestamp, closedAt: timestamp });
	files.push({ datasetRid, transactionRid, path: "sample.txt", sizeBytes: 3, content: "abc" });
	await flush();
	expect((await pg`select name from resources where rid = ${datasetRid}`)[0].name).toBe(name);
	const responses = [
		await call(`/stream-worker/${runRid}/${podName}/heapdump`),
		await call(`/stream-worker/${runRid}/${podName}/heaphistogram`),
		await call(`/stream-worker/${runRid}/${podName}/threaddump`),
	];
	for (const response of responses) {
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/octet-stream");
	}
	const [header, snapshot] = (await responses[0].text()).split("\n");
	expect(header).toBe(`JAVA PROFILE 1.0.2\0${runRid}:${podName}`);
	expect(JSON.parse(snapshot)).toEqual({ datasetRid, transactionRid, files: [{ path: "sample.txt", sizeBytes: 3 }] });
	expect(await responses[1].text()).toContain("Total 1 3");
	expect(await responses[2].text()).toContain(`local run state: SUCCEEDED, branch: master, dataset: ${datasetRid}`);
	files.splice(files.findIndex((entry) => entry.datasetRid === datasetRid), 1);
	resources.splice(resources.findIndex((entry) => entry.rid === datasetRid), 1);
	transactions.splice(transactions.findIndex((entry) => entry.datasetRid === datasetRid), 1);
	await flush();
	for (const path of [
		`/stream-worker/${runRid}/${podName}/heapdump`,
		`/stream-worker/${runRid}/${podName}/heaphistogram`,
		`/stream-worker/${runRid}/${podName}/threaddump`,
	]) {
		const response = await call(path);
		expect(response.status).toBe(404);
		expect((await response.json()).errorName).toBe("StreamWorker:WorkerNotFound");
	}
});

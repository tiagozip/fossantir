import { expect, test } from "bun:test";
import { worksheetStalenessEndpoint } from "../../scripts/operations/worksheet-staleness-endpoints";
import { transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { workbooks } from "../services/vector";

await loadServices();

const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost/vector/api${path}`);
	const method = "POST";
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	}), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.ok).toBe(true);
	return response.json();
};

test("new input commits invalidate a materialized workbook output until it is rebuilt", async () => {
	const workbook = await call("/workbooks", { name: "Input staleness", parentFolderRid: "ri.compass.main.folder.proj-demo" });
	const rid = workbook.workbook.rid;
	const base = `/workbooks/${rid}/branches/master`;
	const input = await call(`${base}/logicNodes`, { spec: { type: "code" }, inputs: [] });
	const output = await call(`${base}/logicNodes`, { spec: { type: "code" }, inputs: [input.logicNode.id] });
	const branch = workbooks.get(rid)?.branches.get("master");
	const inputNode = branch?.dataNodes.get(input.dataNode.id);
	const outputNode = branch?.dataNodes.get(output.dataNode.id);
	if (!inputNode || !outputNode) throw new Error("Missing workbook nodes");
	inputNode.info.datasetRid = "ri.foundry.main.dataset.flights";
	outputNode.info.datasetRid = "ri.foundry.main.dataset.airports";
	const now = new Date(Date.now() + 1000).toISOString();
	const later = new Date(Date.now() + 2000).toISOString();
	const changed = { rid: crypto.randomUUID(), datasetRid: inputNode.info.datasetRid, branchId: "master", status: "COMMITTED" as const, type: "SNAPSHOT" as const, startedAt: now, closedAt: now };
	const rebuilt = { ...changed, rid: crypto.randomUUID(), datasetRid: outputNode.info.datasetRid, startedAt: later, closedAt: later };
	transactions.push(changed);
	try {
		expect(await call(`${base}/get-staleness`, { nodeIdsFilter: [output.dataNode.id] })).toEqual({ [output.dataNode.id]: { isDataStale: true } });
		transactions.push(rebuilt);
		try {
			expect(await call(`${base}/get-staleness`, { nodeIdsFilter: [output.dataNode.id] })).toEqual({ [output.dataNode.id]: { isDataStale: false } });
			expect(await call(`${base}/get-staleness`, {})).toEqual({
				[input.dataNode.id]: { isDataStale: false },
				[output.dataNode.id]: { isDataStale: false },
			});
			expect(await call(`${base}/get-staleness`, { nodeIdsFilter: [] })).toEqual({});
		} finally {
			transactions.splice(transactions.indexOf(rebuilt), 1);
		}
	} finally {
		transactions.splice(transactions.indexOf(changed), 1);
	}
});

test("workbook staleness filters branch nodes and uses materialized dataset state", async () => {
	expect(worksheetStalenessEndpoint("StalenessService", "/workbooks/{workbookRid}/branches/{branch}/get-staleness")).toBe("vectorApi");
	const workbook = await call("/workbooks", { name: "Staleness workbook", parentFolderRid: "ri.compass.main.folder.proj-demo" });
	const rid = workbook.workbook.rid;
	const node = await call(`/workbooks/${rid}/branches/master/logicNodes`, { spec: { type: "code" }, inputs: [] });
	const id = node.dataNode.id;
	const path = `/workbooks/${rid}/branches/master/get-staleness`;
	expect(await call(path, { nodeIdsFilter: [id, "unknown"] })).toEqual({ [id]: { isDataStale: true } });
	const stored = workbooks.get(rid)?.branches.get("master")?.dataNodes.get(id);
	if (!stored) throw new Error("Missing workbook node");
	stored.info.datasetRid = "ri.foundry.main.dataset.flights";
	expect(await call(path, { nodeIdsFilter: [id] })).toEqual({ [id]: { isDataStale: false } });
	expect(await call(path, {})).toEqual({ [id]: { isDataStale: false } });
	const branchName = `feature-${crypto.randomUUID()}`;
	await call(`/workbooks/${rid}/branches`, { name: branchName, fromBranchName: "master" });
	const featurePath = `/workbooks/${rid}/branches/${branchName}/get-staleness`;
	expect(await call(featurePath, { nodeIdsFilter: [id] })).toEqual({ [id]: { isDataStale: true } });
	const now = new Date().toISOString();
	const committed = { rid: crypto.randomUUID(), datasetRid: stored.info.datasetRid, branchId: branchName, status: "COMMITTED" as const, type: "SNAPSHOT" as const, startedAt: now, closedAt: now };
	transactions.push(committed);
	try {
		expect(await call(featurePath, { nodeIdsFilter: [id] })).toEqual({ [id]: { isDataStale: false } });
		expect(await call(path, { nodeIdsFilter: [id] })).toEqual({ [id]: { isDataStale: false } });
	} finally {
		transactions.splice(transactions.indexOf(committed), 1);
	}
	expect(await call(featurePath, { nodeIdsFilter: [id] })).toEqual({ [id]: { isDataStale: true } });
	expect(await call(path, { nodeIdsFilter: [id] })).toEqual({ [id]: { isDataStale: false } });
});

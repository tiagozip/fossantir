import { expect, test } from "bun:test";
import { flush } from "../lib/store";
import { dispatch, loadServices } from "../router";

const call = async (method: string, path: string, value?: unknown, status = 200) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: value === undefined ? undefined : JSON.stringify(value),
	}), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	expect(response.status).toBe(status);
	return status === 204 ? undefined : response.json();
};

test("spark session invalidation evicts materialized previews on only the selected branch", async () => {
	await loadServices();
	try {
		const { workbook: { rid } } = await call("POST", "/vector/api/workbooks", { name: "cache", parentFolderRid: "ri.compass.main.folder.0" });
		const { logicNode, dataNode } = await call("POST", `/vector/api/workbooks/${rid}/branches/master/logicNodes`, {
			spec: { type: "manualEntryDataset", manualEntryDataset: { columnNames: ["id"], data: [[7]] } },
			inputs: [],
		});
		await call("POST", `/vector/api/workbooks/${rid}/branches/master/dataNodes/${dataNode.id}/shouldCache`, true, 204);
		await call("POST", `/vector/api/workbooks/${rid}/branches`, { name: "other", fromBranchName: "master" });
		const cached = (branch: string) => call("GET", `/ai-fde/api/workbooks/${rid}/branches/${branch}/cachedDataNodes`);
		const preview = (branch: string) => call("GET", `/vector/api/workbooks/${rid}/branches/${branch}/logicNodes/${logicNode.id}/buildOutputs`);
		expect(await cached("master")).toEqual({ cachedDataNodes: [] });
		const expected = { cachedDataNodes: [dataNode.id] };
		expect((await preview("master")).unredacted.dataNodeOutput.preview.table.rows).toEqual([["7"]]);
		await preview("other");
		expect(await cached("master")).toEqual(expected);
		expect(await cached("other")).toEqual(expected);
		await call("POST", `/ai-fde/api/workbooks/${rid}/branches/master/invalidateSparkModule`, undefined, 204);
		expect(await cached("master")).toEqual({ cachedDataNodes: [] });
		expect(await cached("other")).toEqual(expected);
		await preview("master");
		expect(await cached("master")).toEqual(expected);
		await call("PUT", `/vector/api/workbooks/${rid}/branches/master/logicNodes/${logicNode.id}`, {
			spec: { type: "manualEntryDataset", manualEntryDataset: { columnNames: ["id"], data: [[8]] } },
			inputs: [],
		});
		expect(await cached("master")).toEqual({ cachedDataNodes: [] });
		expect((await preview("master")).unredacted.dataNodeOutput.preview.table.rows).toEqual([["8"]]);
		await call("POST", `/vector/api/workbooks/${rid}/branches/master/dataNodes/${dataNode.id}/shouldCache`, false, 204);
		await preview("master");
		expect(await cached("master")).toEqual({ cachedDataNodes: [] });
	} finally {
		await flush();
	}
});

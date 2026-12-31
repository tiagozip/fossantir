import { expect, test } from "bun:test";
import service from "../services/vector";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";

const base = "/vector/api";
const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await service.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`${method} ${path} unhandled`);
	return response;
};
const read = async (method: string, path: string, input?: unknown) => (await call(method, path, input)).json();

test("manual entry build output is computed from the current node and filtered in a batch", async () => {
	const created = await read("POST", "/workbooks", { name: "outputs", parentFolderRid: "ri.compass.main.folder.proj-demo" });
	const path = `/workbooks/${created.workbook.rid}/branches/master/logicNodes`;
	const node = await read("POST", path, { spec: { type: "manualEntryDataset", manualEntryDataset: { columnNames: ["name", "count"], data: [["a", 2], ["b", 4]], schema: [] } }, inputs: [] });
	const id = node.logicNode.id;
	const output = await read("GET", `/workbooks/${created.workbook.rid}/branches/master/logicNodes/${id}/buildOutputs?includeFoundryPreview=true`);
	expect(output.type).toBe("unredacted");
	expect(output.unredacted.dataNodeOutput.preview.table).toEqual({ header: ["name", "count"], rows: [["a", "2"], ["b", "4"]], rowCount: 2, foundryFields: [] });
	const batch = await read("POST", `/workbooks/${created.workbook.rid}/branches/master/logicNodes/buildOutputs-batchGet`, { logicNodeIds: [id, "absent"], includeFoundryPreviews: true });
	expect(Object.keys(batch.responses)).toEqual([id]);
	expect(batch.responses[id]).toEqual(output);
	expect((await call("PUT", `${path}/${id}`, { spec: { type: "manualEntryDataset", manualEntryDataset: { columnNames: ["name"], data: [["changed"]] } }, inputs: [] })).status).toBe(200);
	expect((await read("GET", `${path}/${id}/buildOutputs?includeFoundryPreview=true`)).unredacted.dataNodeOutput.preview.table.rows).toEqual([["changed"]]);
	expect((await read("POST", `${path}/buildOutputs-batchGet`, { logicNodeIds: [] })).responses).toEqual({});
	const datasetRid = createDatasetAt("vector-preview");
	commitCsv(datasetRid, "master", "SNAPSHOT", "value\n9\n11\n", [{ name: "value", type: "INTEGER" }]);
	const imported = await read("POST", path, { spec: { type: "importedDataset", importedDataset: { datasetRid } }, inputs: [] });
	const datasetOutput = await read("GET", `${path}/${imported.logicNode.id}/buildOutputs?includeFoundryPreview=true`);
	expect(datasetOutput.unredacted.dataNodeOutput.preview.table.header).toEqual(["value"]);
	expect(datasetOutput.unredacted.dataNodeOutput.preview.table.rows).toEqual([["9"], ["11"]]);
	expect(datasetOutput.unredacted.dataNodeOutput.preview.table.rowCount).toBe(2);
	const withoutPreview = await read("GET", `${path}/${imported.logicNode.id}/buildOutputs?includeFoundryPreview=false`);
	expect(withoutPreview.unredacted.dataNodeOutput.preview.type).toBe("unknown");
});

import { expect, test } from "bun:test";
import { previewRows } from "../lib/dataset-rows";
import service, { workbookBuildBridge } from "../services/vector";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const svc = path.startsWith("/ai-fde") ? workbookBuildBridge : service;
	const response = await svc.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`${method} ${path} unhandled`);
	return response;
};
const read = async (method: string, path: string, input?: unknown) => (await call(method, path, input)).json();

test("a workbook runs python, sql and r nodes over a dataset and persists their outputs", async () => {
	const created = await read("POST", "/vector/api/workbooks", { name: "polyglot", parentFolderRid: "ri.compass.main.folder.proj-demo" });
	const rid = created.workbook.rid as string;
	const branch = `/vector/api/workbooks/${rid}/branches/master`;
	const node = async (spec: unknown, inputs: string[], outputAlias: string) => (await read("POST", `${branch}/logicNodes`, { spec, inputs, outputAlias })).logicNode.id as string;
	const sales = await node({ type: "manualEntryDataset", manualEntryDataset: { columnNames: ["region", "units", "price"], data: [["east", 2, 10], ["west", 5, 4], ["east", 3, 10], ["west", 1, 4]], schema: [] } }, [], "sales");
	const revenue = await node({ type: "code", code: { language: "PYTHON", code: "revenue = sales.assign(total=sales.units * sales.price)\nprint('rows', len(revenue))", inputSpecs: {} } }, [`${sales}-data`], "revenue");
	const byRegion = await node({ type: "code", code: { language: "SQL", code: "SELECT region, SUM(total) AS total FROM revenue GROUP BY region ORDER BY region", inputSpecs: {} } }, [`${revenue}-data`], "by_region");
	const ranked = await node({ type: "code", code: { language: "R", code: "ranked <- by_region[order(-by_region$total), ]\nranked$rank <- seq_len(nrow(ranked))", inputSpecs: {} } }, [`${byRegion}-data`], "ranked");
	const built = await read("POST", `/ai-fde/api/workbooks/${rid}/branches/master/run-build`, { nodeIdsFilter: [sales], shouldBuildDescendants: true, shouldBuildEphemeralDescendants: true });
	expect(Object.keys(built.nodeBuilds).sort()).toEqual([sales, revenue, byRegion, ranked].sort());
	const output = async (id: string) => (await read("GET", `${branch}/logicNodes/${id}/buildOutputs?includeFoundryPreview=true`)).unredacted;
	const python = await output(revenue);
	expect(python.logicNodeOutput.streams.stderr).toContain("rows 4");
	expect(python.dataNodeOutput.preview.table.header).toEqual(["region", "units", "price", "total"]);
	expect(python.dataNodeOutput.preview.table.rows.map((row: string[]) => row[3])).toEqual(["20", "20", "30", "4"]);
	const sql = await output(byRegion);
	expect(sql.dataNodeOutput.preview.table.rows).toEqual([["east", "50"], ["west", "24"]]);
	const r = await output(ranked);
	expect(r.dataNodeOutput.preview.table.header).toEqual(["region", "total", "rank"]);
	expect(r.dataNodeOutput.preview.table.rows).toEqual([["east", "50", "1"], ["west", "24", "2"]]);
	const dataNodes = (await read("POST", `${branch}/dataNodes-batchGet`, { nodeIds: [`${ranked}-data`] })).nodes ?? [];
	const datasetRid = dataNodes[0]?.info?.datasetRid as string;
	expect(datasetRid).toStartWith("ri.foundry.main.dataset.");
	expect((await previewRows(datasetRid)).rows).toEqual([["east", "50", "1"], ["west", "24", "2"]]);
	await read("PUT", `${branch}/logicNodes/${revenue}`, { spec: { type: "code", code: { language: "PYTHON", code: "raise ValueError('boom')", inputSpecs: {} } }, inputs: [`${sales}-data`], outputAlias: "revenue" });
	await read("POST", `/ai-fde/api/workbooks/${rid}/branches/master/run-build`, { nodeIdsFilter: [revenue] });
	const failed = await output(revenue);
	expect(failed.dataNodeOutput.preview.type).toBe("failed");
	expect(failed.dataNodeOutput.preview.failed.error).toContain("boom");
}, 120000);

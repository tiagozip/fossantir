import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";
import vector from "../services/vector";
import type { Service } from "../router";

const call = async (service: Service, method: string, path: string, body?: unknown) => {
	const url = new URL(`${service.prefix}${path}`, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("vector report widget previews compute from the current workbook node", async () => {
	const created = await call(vector, "POST", "/workbooks", { name: "Report data", parentFolderRid: "ri.compass.main.folder.proj-demo" });
	const rid = created.workbook.rid;
	const nodes = `/workbooks/${rid}/branches/master/logicNodes`;
	const node = await call(vector, "POST", nodes, { spec: { type: "manualEntryDataset", manualEntryDataset: { columnNames: ["Name", "Count"], data: [["<sample>", 3], ["other", 5]] } }, inputs: [] });
	const id = node.logicNode.id;
	const widget = await call(aiFde, "POST", `/report/${rid}/master/${id}`, "ri.report.main.report.preview");
	expect(widget.widgetState).toMatchObject({ version: "1.0.0", workbookRid: rid, parentBranch: "master", logicNodeId: id, tableId: `${id}-data` });
	const preview = await call(aiFde, "POST", "/report/preview", { widgetState: widget.widgetState, parameters: { parameters: {} } });
	expect(preview.status).toBe("FINISHED");
	expect(preview.preview.rowCount).toBe(2);
	const svg = Buffer.from(preview.visualizations[0].base64Svg, "base64").toString();
	expect(svg).toContain("&lt;sample&gt; | 3");
	expect(svg).not.toContain("<sample>");
	await call(vector, "PUT", `${nodes}/${id}`, { spec: { type: "manualEntryDataset", manualEntryDataset: { columnNames: ["Name"], data: [["updated"]] } }, inputs: [] });
	const updated = await call(aiFde, "POST", "/report/preview", { widgetState: widget.widgetState, parameters: { parameters: {} } });
	expect(updated.preview.rowCount).toBe(1);
	expect(Buffer.from(updated.visualizations[0].base64Svg, "base64").toString()).toContain("updated");
	expect(updated.visualizations).not.toEqual(preview.visualizations);
});

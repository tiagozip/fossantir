import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import mergeService from "../services/workbook-merges";
import vector from "../services/vector";

registerExtraSeed();
const invoke = async (service: any, method: string, path: string, body?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body });
	expect(response?.status).toBeGreaterThanOrEqual(200);
	expect(response?.status).toBeLessThan(300);
	return response!.status === 204 ? undefined : response!.json();
};
const vectorCall = (method: string, path: string, body?: unknown) => invoke(vector, method, `/vector/api${path}`, body);
const mergeCall = (method: string, path: string, body?: unknown) => invoke(mergeService, method, `/ai-fde/api${path}`, body);

test("creates, updates, resolves and completes a branch merge", async () => {
	const created = await vectorCall("POST", "/workbooks", { name: "Merge workbook", parentFolderRid: "ri.compass.main.folder.home" });
	const workbookRid = created.workbook.rid;
	await vectorCall("POST", `/workbooks/${workbookRid}/branches`, { name: "feature", fromBranchName: "master" });
	const node = await vectorCall("POST", `/workbooks/${workbookRid}/branches/feature/logicNodes`, { spec: { type: "source", value: 7 }, inputs: [], outputAlias: "merged" });
	const started = await mergeCall("POST", `/workbooks/${workbookRid}/merges`, { sourceBranch: "feature", targetBranch: "master" });
	const merge = started.merge;
	expect(merge.sourceBranch).toBe("feature");
	expect(await mergeCall("GET", `/workbooks/${workbookRid}/merges?status=OPEN`)).toEqual({ merges: [merge] });
	expect(await vectorCall("GET", `/workbooks/${workbookRid}/merges?status=OPEN`)).toEqual({ merges: [merge] });
	expect((await mergeCall("GET", `/workbooks/${workbookRid}/merges/${merge.mergeRid}`)).merge.status).toBe("OPEN");
	expect(await mergeCall("GET", `/workbooks/${workbookRid}/merges/${merge.mergeRid}/stale`)).toBe(false);
	const resolved = await mergeCall("POST", `/workbooks/${workbookRid}/merges/${merge.mergeRid}/resolveBoardMergeConflict`, { logicNodeId: node.logicNode.id, takeFromSource: true });
	expect(resolved.updatedLogicNode.spec).toEqual({ type: "source", value: 7 });
	await vectorCall("POST", `/workbooks/${workbookRid}/branches/feature/logicNodes`, { spec: { type: "source", value: 8 }, inputs: [] });
	expect(await mergeCall("GET", `/workbooks/${workbookRid}/merges/${merge.mergeRid}/stale`)).toBe(true);
	const updated = await mergeCall("POST", `/workbooks/${workbookRid}/merges/${merge.mergeRid}/update`);
	expect(updated.merge.status).toBe("OPEN");
	expect(await mergeCall("GET", `/workbooks/${workbookRid}/merges/${merge.mergeRid}/stale`)).toBe(false);
	await mergeCall("POST", `/workbooks/${workbookRid}/merges/${merge.mergeRid}/complete`, { shouldDeleteSourceBranch: true, shouldUpdateData: true });
	const completed = (await mergeCall("GET", `/workbooks/${workbookRid}/merges/${merge.mergeRid}`)).merge;
	expect(completed.status).toBe("COMPLETED");
	expect(await mergeCall("GET", `/workbooks/${workbookRid}/merges?status=OPEN`)).toEqual({ merges: [] });
	expect(await mergeCall("GET", `/workbooks/${workbookRid}/merges`)).toEqual({ merges: [completed] });
	const mergedNodes = await vectorCall("POST", `/workbooks/${workbookRid}/branches/master/logicNodes-batchGet`);
	expect(mergedNodes.nodes.find((value: { id: string }) => value.id === node.logicNode.id).spec).toEqual({ type: "source", value: 7 });
});

test("closing a merge persists its terminal state", async () => {
	const created = await vectorCall("POST", "/workbooks", { name: "Close merge", parentFolderRid: "ri.compass.main.folder.home" });
	const workbookRid = created.workbook.rid;
	expect(await mergeCall("GET", `/workbooks/${workbookRid}/merges`)).toEqual({ merges: [] });
	await vectorCall("POST", `/workbooks/${workbookRid}/branches`, { name: "draft" });
	const merge = (await mergeCall("POST", `/workbooks/${workbookRid}/merges`, { sourceBranch: "draft" })).merge;
	await mergeCall("POST", `/workbooks/${workbookRid}/merges/${merge.mergeRid}/close`);
	expect((await mergeCall("GET", `/workbooks/${workbookRid}/merges/${merge.mergeRid}`)).merge.status).toBe("CLOSED");
});

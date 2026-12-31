import { expect, test } from "bun:test";
import "./setup";
import { kvGet } from "../db";
import vector, { colorGroupsBridge, workbooks } from "../services/vector";

const request = async (method: string, suffix: string, data: unknown = {}, bridge = true) => {
	const path = `${bridge ? "/ai-fde/api" : "/vector/api"}${suffix}`;
	const url = new URL(path, "http://localhost");
	return (bridge ? colorGroupsBridge : vector).handle({ path, url, method, req: new Request(url, { method }), body: async () => data });
};
const call = async (method: string, suffix: string, data?: unknown, bridge = true) => {
	const response = await request(method, suffix, data, bridge);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("template groups create, update and delete real workbook nodes", async () => {
	const createdWorkbook = await call("POST", "/workbooks", { name: "Template groups", parentFolderRid: "ri.compass.main.folder.0" }, false);
	const rid = createdWorkbook.workbook.rid;
	const path = `/workbooks/${rid}/branches/master/templateGroup`;
	const node = { spec: { type: "python", version: 1 }, inputs: [], outputAlias: "first" };
	const created = await call("POST", path, { templateRid: "template-169", templateVersion: 1, displayName: "Group", paramMap: { threshold: 10 }, addedNodes: { first: node }, updatedNodes: {}, anchorNodes: [] });
	const groupId = created.templateGroup.id;
	const nodeId = created.addedNodes[0].logicNode.id;
	expect(created.templateGroup.childNodes.first.logicNode).toBe(nodeId);
	expect(workbooks.get(rid)?.branches.get("master")?.logicNodes.get(nodeId)?.outputAlias).toBe("first");
	expect((await call("POST", `${path}-batchGet`, {})).templateGroups).toEqual([created.templateGroup]);
	const updated = await call("PUT", `/workbooks/${rid}/branches/master/templateGroup/${groupId}`, { templateVersion: 2, nodes: { addedNodes: { second: { ...node, outputAlias: "second" } }, updatedNodes: { first: { logicNodeId: nodeId, spec: { type: "python", version: 2 }, inputs: [], outputAlias: "changed" } }, deletedNodes: [], orphanedNodes: [], anchorNodes: [] } });
	expect(updated.updatedNodes[0].logicNode.spec.version).toBe(2);
	expect(updated.templateGroup.paramMap).toEqual({ threshold: 10 });
	expect(updated.templateGroup.childNodes.second.logicNode).toBe(updated.addedNodes[0].logicNode.id);
	const stored = await kvGet<{ branches: [string, { templateGroups: Record<string, unknown> }][] }>("vector-workbook", rid);
	expect(stored?.branches[0][1].templateGroups[groupId]).toEqual(updated.templateGroup);
	const secondId = updated.addedNodes[0].logicNode.id;
	const detached = await call("PUT", `${path}/${groupId}`, { nodes: { updatedNodes: { second: { logicNodeId: secondId, ...node } }, orphanedNodes: [secondId] } });
	expect(detached.templateGroup.childNodes.second).toBeUndefined();
	expect(workbooks.get(rid)?.branches.get("master")?.logicNodes.has(secondId)).toBe(true);
	expect((await request("PUT", `${path}/${groupId}`, { nodes: { deletedNodes: [secondId] } }))?.status).toBe(400);
	await call("POST", `/workbooks/${rid}/branches`, { name: "copy", fromBranchName: "master" }, false);
	expect((await call("POST", `/workbooks/${rid}/branches/copy/templateGroup-batchGet`, {})).templateGroups).toEqual([detached.templateGroup]);
	const deleted = await request("POST", `/workbooks/${rid}/branches/master/templateGroup/${groupId}/delete`, { deletedNodes: [nodeId] });
	expect(deleted?.status).toBe(204);
	expect(workbooks.get(rid)?.branches.get("master")?.logicNodes.has(nodeId)).toBe(false);
	expect(workbooks.get(rid)?.branches.get("master")?.logicNodes.has(updated.addedNodes[0].logicNode.id)).toBe(true);
	expect((await call("POST", `${path}-batchGet`, {})).templateGroups).toEqual([]);
	expect((await request("PUT", `${path}/${groupId}`, {}))?.status).toBe(404);
	expect((await call("POST", `/workbooks/${rid}/branches/copy/templateGroup-batchGet`, {})).templateGroups).toHaveLength(1);
});

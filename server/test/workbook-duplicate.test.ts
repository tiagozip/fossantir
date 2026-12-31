import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import { state as compassState } from "../lib/compass-state";
import { createDatasetAt } from "../lib/dataset-write";
import { byRid, me, now, resources } from "../lib/store";
import type { Ctx } from "../router";

await migrate();
const { default: vector, workbookDuplicateBridge } = await import("../services/vector");

const call = async (svc: { handle: (ctx: Ctx) => Promise<Response | undefined> | Response | undefined }, method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await svc.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => body } as Ctx);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("workbook duplicate inspects cross-project imports and clones branches with or without importing", async () => {
	const sourceProjectRid = `ri.compass.main.folder.src-${crypto.randomUUID()}`;
	const targetProjectRid = `ri.compass.main.folder.dst-${crypto.randomUUID()}`;
	const stamp = now();
	for (const [rid, name] of [
		[sourceProjectRid, "Source Project"],
		[targetProjectRid, "Target Project"],
	] as const) {
		resources.push({ rid, name, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: me.id, createdAt: stamp, updatedAt: stamp });
	}
	const datasetRid = createDatasetAt("/Source Project/external-input");
	const created = await (await call(vector, "POST", "/vector/api/workbooks", { name: "source-wb", parentFolderRid: sourceProjectRid })).json();
	const sourceRid = created.workbook.rid as string;
	const createdNode = await (
		await call(vector, "POST", `/vector/api/workbooks/${sourceRid}/branches/master/logicNodes`, {
			spec: { type: "importedDataset", importedDataset: { datasetRid } },
			inputs: [],
		})
	).json();

	const sameProjectImports = await (
		await call(workbookDuplicateBridge, "POST", `/ai-fde/api/workbooks/${sourceRid}/branches/master/duplicate/imports`, {
			parentFolderRid: sourceProjectRid,
		})
	).json();
	expect(sameProjectImports.rids).toEqual([]);

	const crossProjectImports = await (
		await call(workbookDuplicateBridge, "POST", `/ai-fde/api/workbooks/${sourceRid}/branches/master/duplicate/imports`, {
			parentFolderRid: targetProjectRid,
		})
	).json();
	expect(crossProjectImports.rids).toEqual([datasetRid]);

	const noImport = await (
		await call(workbookDuplicateBridge, "POST", `/ai-fde/api/workbooks/${sourceRid}/branches/master/duplicate-no-import`, {
			parentFolderRid: targetProjectRid,
			name: "copied-no-import",
		})
	).json();
	expect(noImport.workbookRid).toStartWith("ri.vector.main.workbook.");
	expect(byRid(noImport.workbookRid)?.parent).toBe(targetProjectRid);
	expect(compassState.imports[targetProjectRid] ?? []).not.toContain(datasetRid);

	const copiedNodes = await (await call(vector, "POST", `/vector/api/workbooks/${noImport.workbookRid}/branches/master/logicNodes-batchGet`, {})).json();
	expect(copiedNodes.nodes.map((n: { id: string }) => n.id)).toEqual([createdNode.logicNode.id]);
	expect((await call(vector, "PUT", `/vector/api/workbooks/${noImport.workbookRid}/branches/master/logicNodes/${createdNode.logicNode.id}`, {
		spec: { type: "manualEntryDataset", manualEntryDataset: { columnNames: ["changed"], data: [["copy-only"]] } },
		inputs: [],
	})).status).toBe(200);
	const originalNodes = await (await call(vector, "POST", `/vector/api/workbooks/${sourceRid}/branches/master/logicNodes-batchGet`, {})).json();
	expect(originalNodes.nodes[0].spec).toEqual({ type: "importedDataset", importedDataset: { datasetRid } });

	const withImport = await (
		await call(workbookDuplicateBridge, "POST", `/ai-fde/api/workbooks/${sourceRid}/branches/master/duplicate`, {
			parentFolderRid: targetProjectRid,
			name: "copied-with-import",
		})
	).json();
	expect(withImport.workbookRid).toStartWith("ri.vector.main.workbook.");
	expect(compassState.imports[targetProjectRid]).toContain(datasetRid);

	const afterImports = await (
		await call(workbookDuplicateBridge, "POST", `/ai-fde/api/workbooks/${sourceRid}/branches/master/duplicate/imports`, {
			parentFolderRid: targetProjectRid,
		})
	).json();
	expect(afterImports.rids).toEqual([]);

	const vectorImports = await (
		await call(vector, "POST", `/vector/api/workbooks/${sourceRid}/branches/master/duplicate/imports`, {
			parentFolderRid: targetProjectRid,
		})
	).json();
	expect(vectorImports.rids).toEqual([]);

	const storedCompass = await kvGet<{ imports?: Record<string, string[]> }>("compass", "state");
	expect(storedCompass?.imports?.[targetProjectRid]).toContain(datasetRid);

	const stored = await kvGet<{ name: string }>("vector-workbook", withImport.workbookRid);
	expect(stored?.name).toBe("copied-with-import");
});

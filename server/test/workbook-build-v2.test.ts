import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import type { Ctx } from "../router";

await migrate();
const { default: vector, workbookBuildBridge } = await import("../services/vector");

const call = async (svc: { handle: (ctx: Ctx) => Promise<Response | undefined> | Response | undefined }, method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await svc.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => body } as Ctx);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("workbook build v2 runs selected nodes and descendants and cancels builds", async () => {
	const created = await (await call(vector, "POST", "/vector/api/workbooks", { name: "build-v2", parentFolderRid: "ri.compass.main.folder.0" })).json();
	const rid = created.workbook.rid as string;
	const nodesPath = `/vector/api/workbooks/${rid}/branches/master/logicNodes`;
	const root = (await (await call(vector, "POST", nodesPath, { spec: { type: "manualEntryDataset", manualEntryDataset: { columnNames: ["x"], data: [["1"]] } }, inputs: [] })).json()).logicNode.id as string;
	const savedChild = (await (await call(vector, "POST", nodesPath, { spec: { type: "code", code: { language: "PYTHON", code: "pass" } }, inputs: [`${root}-data`] })).json()).logicNode.id as string;
	const ephemeralChild = (await (await call(vector, "POST", nodesPath, { spec: { type: "code", code: { language: "PYTHON", code: "pass" } }, inputs: [`${root}-data`] })).json()).logicNode.id as string;
	expect((await call(vector, "POST", `/vector/api/workbooks/${rid}/branches/master/dataNodes/${ephemeralChild}-data/shouldPersist`, { shouldPersist: "DO_NOT_PERSIST" })).status).toBe(204);

	const savedRun = await (
		await call(workbookBuildBridge, "POST", `/ai-fde/api/workbooks/${rid}/branches/master/run-build`, {
			nodeIdsFilter: [root],
			shouldBuildDescendants: true,
			shouldBuildEphemeralDescendants: false,
		})
	).json();
	expect(Object.keys(savedRun.nodeBuilds).sort()).toEqual([root, savedChild].sort());
	expect(savedRun.staleNodes).toEqual([ephemeralChild]);
	expect(savedRun.nodeBuilds[root].vector.buildRid).toStartWith("ri.foundry.main.build.");

	const running = await (await call(workbookBuildBridge, "POST", `/ai-fde/api/workbooks/${rid}/branches/master/get-running`, {})).json();
	expect(Object.keys(running.nodeBuilds).sort()).toEqual([root, savedChild].sort());

	const partialCancel = await (
		await call(workbookBuildBridge, "POST", `/ai-fde/api/workbooks/${rid}/branches/master/cancel-build`, {
			nodeIdsFilter: [root],
		})
	).json();
	expect(partialCancel.canceledNodeIds).toEqual([root]);
	expect(Object.keys(partialCancel.nodeBuilds)).toEqual([savedChild]);

	const fullCancel = await (
		await call(vector, "POST", `/vector/api/workbooks/${rid}/branches/master/cancel-build`, {
			buildRids: [savedRun.nodeBuilds[savedChild].vector.buildRid],
		})
	).json();
	expect(fullCancel.canceledNodeIds).toEqual([savedChild]);
	expect(fullCancel.nodeBuilds).toEqual({});

	const stored = await kvGet<{ branches: [string, { nodeBuilds?: Record<string, unknown> }][] }>("vector-workbook", rid);
	expect(stored?.branches[0][1].nodeBuilds).toEqual({});
});

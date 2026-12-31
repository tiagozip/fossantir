import { expect, test } from "bun:test";
import { migrate } from "../db";
import { flush } from "../lib/store";
import service from "../services/vector";

await migrate();

test("data node flags and batch persistence update workbook state", async () => {
	try {
		const call = async (path: string, body: unknown, status = 200) => {
			const url = new URL(`http://localhost/vector/api${path}`);
			const response = await service.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => body });
			if (!response) throw new Error(`unhandled ${path}`);
			expect(response.status).toBe(status);
			return status === 204 ? null : response.json();
		};
		const created = await call("/workbooks", { name: "flags", parentFolderRid: "ri.compass.main.folder.0" });
		const rid = encodeURIComponent(created.workbook.rid);
		const base = `/workbooks/${rid}/branches/master`;
		const node = await call(`${base}/logicNodes`, { spec: { type: "python", version: 1 }, inputs: [], outputAlias: "out" });
		const id = node.dataNode.id;
		const flags = {
			shouldCache: `/workbooks/${rid}/branches/master/dataNodes/${id}/shouldCache`,
			shouldRowCount: `/workbooks/${rid}/branches/master/dataNodes/${id}/shouldRowCount`,
			shouldSever: `/workbooks/${rid}/branches/master/dataNodes/${id}/shouldSever`,
		};
		for (const [flag, path] of Object.entries(flags)) {
			await call(path, { [flag]: true }, 204);
			const read = await call(`${base}/dataNodes-batchGet`, { nodeIds: [id] });
			expect(read.dataNodes[0].info[flag]).toBe(true);
		}
		const batchPersist = `/workbooks/${rid}/branches/master/dataNodes-batchSetShouldPersist`;
		await call(batchPersist, { nodeIds: [id], shouldPersist: "ALWAYS" }, 204);
		let read = await call(`${base}/dataNodes-batchGet`, { nodeIds: [id] });
		expect(read.dataNodes[0].info.shouldPersist).toBe("ALWAYS");
		for (const [flag, path] of Object.entries(flags)) {
			await call(path, { [flag]: false }, 204);
			read = await call(`${base}/dataNodes-batchGet`, { nodeIds: [id] });
			expect(read.dataNodes[0].info[flag]).toBe(false);
		}
		await call(batchPersist, { nodeIds: [id], shouldPersist: "NEVER" }, 204);
		read = await call(`${base}/dataNodes-batchGet`, { nodeIds: [id] });
		expect(read.dataNodes[0].info.shouldPersist).toBe("NEVER");
	} finally {
		await flush();
	}
}, 60_000);

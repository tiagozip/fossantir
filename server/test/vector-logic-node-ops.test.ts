import { expect, test } from "bun:test";
import { migrate } from "../db";
import type { Ctx } from "../router";

await migrate();
const vector = (await import("../services/vector")).default;
const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost/vector/api${path}`);
	const response = await vector.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => body } as Ctx);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("batch and individual logic node operations share branch state", async () => {
	const created = await (await call("POST", "/workbooks", { name: "nodes", parentFolderRid: "ri.compass.main.folder.0" })).json();
	const base = `/workbooks/${created.workbook.rid}/branches/master`;
	const node = (code: string, outputAlias: string) => ({ spec: { type: "code", code: { code } }, inputs: [], outputAlias });
	const result = await (await call("POST", `/workbooks/${created.workbook.rid}/branches/master/logicNodes-batchCreate`, { requests: [node("first", "one"), node("second", "two")] })).json();
	const [first, second] = result.responses.map((r: { logicNode: { id: string } }) => r.logicNode.id);
	const updated = await (await call("POST", `/workbooks/${created.workbook.rid}/branches/master/logicNodes-batchUpdate`, { requests: { [first]: node("changed", "three") } })).json();
	expect(updated.logicNodes[first].outputAlias).toBe("three");
	expect((await (await call("GET", `/workbooks/${created.workbook.rid}/branches/master/logicNodes/${first}/getCode`)).json()).code).toBe("changed");
	const status = await (await call("POST", `/workbooks/${created.workbook.rid}/branches/master/logicNodes-jobSpecUpdateStatus`, { nodeIdsFilter: [first, "missing"] })).json();
	expect(Object.keys(status.status)).toEqual([first]);
	const single = await (await call("PUT", `${base}/logicNodes/${second}`, node("revised", "four"))).json();
	expect(single.logicNode.outputAlias).toBe("four");
	expect((await (await call("GET", `${base}/logicNodes/${second}/getCode`)).json()).code).toBe("revised");
	expect((await call("DELETE", `${base}/logicNodes/${second}`)).status).toBe(204);
	expect((await call("POST", `/workbooks/${created.workbook.rid}/branches/master/logicNodes-batchDelete`, { nodeIds: [first] })).status).toBe(204);
	expect((await (await call("POST", `${base}/logicNodes-batchGet`, {})).json()).nodes).toEqual([]);
});

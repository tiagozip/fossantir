import { expect, test } from "bun:test";
import { migrate, pg } from "../db";

await migrate();
const service = (await import("../services/vector")).default;
const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	expect(response.status).toBeLessThan(300);
	return response;
};

test("display node options persist and batch reads filter by requested ids", async () => {
	const created = await (await call("POST", "/vector/api/workbooks", { name: "display options", parentFolderRid: "ri.compass.main.folder.proj-demo" })).json();
	const rid = created.workbook.rid;
	const makeNode = async () => (await (await call("POST", `/vector/api/workbooks/${rid}/branches/master/logicNodes`, { spec: { type: "code", code: { code: "1" } }, inputs: [] })).json()).displayNode.id;
	const first = await makeNode();
	const second = await makeNode();
	await call("PUT", `/vector/api/workbooks/${rid}/branches/master/displayNodes/${first}/displayOptions`, { position: { x: 8, y: 9 } });
	await call("PUT", `/vector/api/workbooks/${rid}/branches/master/displayNodes/${first}/percents`, { dataNodePercent: 25, logicNodePercent: 75 });
	await call("PUT", `/vector/api/workbooks/${rid}/branches/master/displayNodes/${first}/show-descriptions`, { showDescription: false });
	const dimensions = { width: 300, height: 200 };
	const options = { position: { x: 8, y: 9 }, dimensions };
	const displaySpec = (id: string, percent = 0) => ({ type: "collapsed", collapsed: { logicNode: { logicNodeId: id, percent: 100 - percent }, dataNode: { dataNodeId: `${id}-data`, percent, showDescription: !percent } } });
	const before = await (await call("POST", `/vector/api/workbooks/${rid}/branches/master/displayNodes-batchGet`, { nodeIds: [first] })).json();
	expect(before.displayNodes).toEqual([{ id: first, options, displaySpec: displaySpec(first, 25) }]);
	expect((await call("POST", `/vector/api/workbooks/${rid}/branches/master/displayNodes-batchUpdateDisplayOptions`, { requests: { [first]: { dimensions: { width: 120, height: 60 } }, [second]: { position: { x: 20, y: 30 } } } })).status).toBe(204);
	const after = await (await call("POST", `/vector/api/workbooks/${rid}/branches/master/displayNodes-batchGet`, {})).json();
	expect(after.displayNodes).toEqual([{ id: first, options: { ...options, dimensions: { width: 120, height: 60 } }, displaySpec: displaySpec(first, 25) }, { id: second, options: { position: { x: 20, y: 30 }, dimensions }, displaySpec: displaySpec(second) }]);
	const [stored] = await pg`select value from kv where namespace = 'vector-workbook' and key = ${rid}`;
	expect(JSON.stringify(stored.value)).toContain('"width":120');
});

import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
const call = async (path: string, input: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("workbook consoles execute SQL and scope results, cancellation and reset", async () => {
	const created = await (await call("/vector/api/workbooks", { name: "Console", parentFolderRid: "ri.compass.main.folder.0" })).json();
	const rid = created.workbook.rid;
	const execute = `/ai-fde/api/workbooks/${rid}/branches/master/consoles/7/executeCommand`;
	const poll = `/ai-fde/api/workbooks/${rid}/branches/master/consoles/7/poll`;
	const cancel = `/ai-fde/api/workbooks/${rid}/branches/master/consoles/7/cancelCommand`;
	const reset = `/ai-fde/api/workbooks/${rid}/branches/master/consoles/7/reset`;
	const language = "SQL";
	const finish = async (resultId: string) => {
		for (const _ of Array.from({ length: 200 })) {
			const response = await call(poll, { language, resultId });
			expect(response.status).toBe(200);
			const result = await response.json();
			if (result.type === "result") return result.result;
			await Bun.sleep(20);
		}
		throw new Error("console timed out");
	};
	const resultId = (await (await call(execute, { language, command: "select 2 + 3 as total" })).json()).resultId;
	const result = await finish(resultId);
	expect(result.successful).toBe(true);
	expect(JSON.parse(result.stdout)).toEqual({ columns: ["total"], rows: [[5]] });
	const next = (await (await call(execute, { language, command: "select 9 * 2 as total" })).json()).resultId;
	expect(JSON.parse((await finish(next)).stdout).rows).toEqual([[18]]);
	expect((await call(poll.replace("consoles/7", "consoles/8"), { language, resultId })).status).toBe(404);
	const pending = (await (await call(execute, { language, command: "select sum(i) from range(1000000000) t(i)" })).json()).resultId;
	expect((await call(cancel, { language, resultId: pending })).status).toBe(204);
	expect((await finish(pending)).stderr).toBe("Command cancelled");
	expect(await (await call(reset, { language })).json()).toEqual({ successful: true, scope: [] });
	expect((await call(poll, { language, resultId })).status).toBe(404);
	const forbidden = (await (await call(execute, { language, command: "select * from read_csv('/tmp/workbook-console-test.csv')" })).json()).resultId;
	expect((await finish(forbidden)).successful).toBe(false);
	const invalid = (await (await call(execute, { language, command: "create table foo (id integer)" })).json()).resultId;
	expect((await finish(invalid)).stderr).toContain("Only SELECT");
	expect((await call(execute, { language, command: "" })).status).toBe(400);
});

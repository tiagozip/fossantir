import { describe, expect, test } from "bun:test";
import logicApp from "./logic-app";
import { addExecution, executions } from "./_logic-execution-store";

const call = async (path: string, body: unknown) => {
	const res = await logicApp.handle({
		req: new Request(`http://localhost${path}`, {
			method: "POST",
			body: JSON.stringify(body),
			headers: { "content-type": "application/json" },
		}),
		url: new URL(`http://localhost${path}`),
		path,
		method: "POST",
		body: async () => body,
	});
	if (!res) throw new Error("handler returned undefined");
	return res;
};

describe("eddie-logic-executor", () => {
	test("returns metadata/details batches and executions page", async () => {
		executions.length = 0;
		addExecution({
			executionId: "exec-1",
			logicRid: "ri.logic.main.logic.1",
			functionId: "fn-1",
			versionId: "v1",
			executionStartTimestamp: "2026-01-01T00:00:00Z",
			executionEndTimestamp: "2026-01-01T00:00:01Z",
			arguments: { a: 1 },
			debugMessages: [],
		});

		const meta = await call(
			"/eddie-logic-executor/api/telemetry/get-execution-metadata-batch",
			{ executionIds: ["exec-1"] },
		);
		expect(meta.status).toBe(200);
		const metaJson = await meta.json();
		expect(metaJson.executionMetadata["exec-1"].logicRid).toBe(
			"ri.logic.main.logic.1",
		);

		const details = await call(
			"/eddie-logic-executor/api/telemetry/get-execution-details-batch",
			{ executionIds: ["exec-1"] },
		);
		expect(details.status).toBe(200);
		const detailsJson = await details.json();
		expect(detailsJson.executionDetails["exec-1"].arguments.a).toBe(1);

		const page = await call(
			"/eddie-logic-executor/api/telemetry/ri.logic.main.logic.1/fn-1/get-executions-page-for-function",
			{ pageSize: 10, direction: "TIMESTAMP_DESCENDING" },
		);
		expect(page.status).toBe(200);
		const pageJson = await page.json();
		expect(pageJson.executions.length).toBe(1);
		expect(pageJson.executions[0].executionId).toBe("exec-1");
	});
});

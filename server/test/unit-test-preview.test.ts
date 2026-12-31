import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const req = new Request(url, { method: "POST", body: JSON.stringify(payload) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`No response for ${path}`);
	return response;
};

const request = async (rid: string) => {
	const response = await call("/unit-test-preview/request", {
		type: "pipelineUnitTest",
		pipelineUnitTest: {
			pipeline: { transforms: [{ id: "sample", transformId: "noOpTable", arguments: {
				dataset: { type: "primitive", primitive: { type: "dataset", dataset: { rid, readMode: "DEFAULT" } } },
			} }] },
			nodeToPreview: { type: "transform", transform: "sample" },
			test: { id: "test-preview" },
			testData: [],
		},
	});
	expect(response.status).toBe(200);
	return (await response.json()).result.success.jobId as string;
};

test("preview runs the chosen transform and returns stored rows; cancelled jobs do not execute", async () => {
	const jobId = await request("ri.foundry.main.dataset.flights");
	const [pending] = await pg`select status, result from eddie_unit_test_previews where job_id = ${jobId}`;
	expect(pending).toMatchObject({ status: "PENDING", result: null });
	const response = await call("/unit-test-preview/result", { jobId });
	expect(response.status).toBe(200);
	const output = (await response.json()).result;
	expect(output.type).toBe("success");
	const table = output.success.pipelineUnitTest.results.dataset.tabular;
	expect(table.header.map((column: { name: string }) => column.name)).toContain("origin");
	expect(table.rows).toHaveLength(3);
	expect(table.rows[0]).toContain("JFK");
	const [finished] = await pg`select status, result from eddie_unit_test_previews where job_id = ${jobId}`;
	expect(finished).toEqual({ status: "FINISHED", result: output });
	const airports = await request("ri.foundry.main.dataset.airports");
	const airportOutput = (await (await call("/unit-test-preview/result", { jobId: airports })).json()).result;
	expect(airportOutput.type).toBe("success");
	expect(airportOutput.success.pipelineUnitTest.results.dataset.tabular.header).not.toEqual(table.header);
	expect(await (await call("/unit-test-preview/result", { jobId })).json()).toEqual({ result: output });
	expect((await call("/unit-test-preview/cancel", { jobId })).status).toBe(204);
	expect(await (await call("/unit-test-preview/result", { jobId })).json()).toEqual({ result: output });
	const cancelled = await request("ri.foundry.main.dataset.airports");
	expect((await call("/unit-test-preview/cancel", { jobId: cancelled })).status).toBe(204);
	const status = await (await call("/unit-test-preview/result", { jobId: cancelled })).json();
	expect(status.result).toMatchObject({ type: "error", error: { generic: { message: "Preview cancelled" } } });
	const [cancelledRow] = await pg`select status, result from eddie_unit_test_previews where job_id = ${cancelled}`;
	expect(cancelledRow).toEqual({ status: "CANCELLED", result: null });
});

import { expect, test } from "bun:test";
import "./setup";
import { migrate } from "../db";
import { dispatch, loadServices } from "../router";

await migrate();
await loadServices();

const call = async (method: string, path: string, data?: unknown, status = 200) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(data ?? {}) }) }), url, path);
	expect(response?.status).toBe(status);
	return response?.json();
};

test("job specs are isolated by workflow and streaming status is used when batch is absent", async () => {
	const first = await call("POST", "/taurus/api/workflow", {});
	const second = await call("POST", "/taurus/api/workflow", {});
	const { jobSpec } = await call("POST", `/taurus/api/${first.workflowRid}/jobSpec`, { jobType: "streaming" });
	const status = await call("GET", `/taurus/api/${first.workflowRid}/jobSpecStatus`);
	expect(status.upToDate.v1.jobSpecRid).toBe(jobSpec.jobSpecRid);
	expect(await call("GET", `/taurus/api/${second.workflowRid}/jobSpecStatus`)).toBeNull();
	expect(await call("GET", `/taurus/api/${second.workflowRid}/jobSpecStatusByJobType`)).toEqual({ batch: null, streaming: null });
	await call("DELETE", `/taurus/api/workflow/${first.workflowRid}`);
	await call("DELETE", `/taurus/api/workflow/${second.workflowRid}`);
});

test("taurus keeps separate job specs with their creation versions", async () => {
	const { workflowRid } = await call("POST", "/taurus/api/workflow", {});
	expect(await call("GET", `/taurus/api/${workflowRid}/jobSpecStatusByJobType`)).toEqual({ batch: null, streaming: null });
	const { jobSpec: batch } = await call("POST", `/taurus/api/${workflowRid}/jobSpec`, { jobType: "batch", parameters: { parallelism: 2 } });
	expect(batch.parameters.parallelism).toBe(2);
	await call("PUT", `/taurus/api/workflow/${workflowRid}`, {});
	const { jobSpec: streaming } = await call("POST", `/taurus/api/${workflowRid}/jobSpec`, { jobType: "streaming" });
	const sparkStatus = { type: "upToDate", upToDate: { v1: { creationContext: { type: "spark", spark: { workflowVersion: 1 } }, jobSpecRid: batch.jobSpecRid } } };
	expect(await call("GET", `/taurus/api/${workflowRid}/jobSpecStatus`)).toEqual(sparkStatus);
	expect(await call("GET", `/taurus/api/${workflowRid}/jobSpecStatusByJobType`)).toEqual({ batch: sparkStatus, streaming: { type: "upToDate", upToDate: { v1: { creationContext: { type: "streaming", streaming: { workflowVersion: 2 } }, jobSpecRid: streaming.jobSpecRid } } } });
	expect(streaming.jobSpecRid).not.toBe(batch.jobSpecRid);
	const { jobSpec: replacement } = await call("POST", `/taurus/api/${workflowRid}/jobSpec`, { jobType: "batch", jobSpecRid: batch.jobSpecRid, parameters: { parallelism: 4 } });
	expect(replacement.parameters.parallelism).toBe(4);
	const statuses = await call("GET", `/taurus/api/${workflowRid}/jobSpecStatusByJobType`);
	expect(statuses.batch.upToDate.v1).toEqual({ creationContext: { type: "spark", spark: { workflowVersion: 2 } }, jobSpecRid: batch.jobSpecRid });
	expect(statuses.streaming.upToDate.v1.jobSpecRid).toBe(streaming.jobSpecRid);
	expect(await call("GET", `/taurus/api/${workflowRid}/jobSpecStatus`)).toEqual(statuses.batch);
	await call("DELETE", `/taurus/api/workflow/${workflowRid}`);
	for (const action of ["jobSpecStatus", "jobSpecStatusByJobType"]) {
		const error = await call("GET", `/taurus/api/${workflowRid}/${action}`, undefined, 404);
		expect(error.errorName).toBe("Taurus:WorkflowNotFound");
	}
});

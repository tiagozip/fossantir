import { expect, test } from "bun:test";
import svc from "../services/unit-test-runner";
import eddie from "../services/eddie-unit-test-runner";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await svc.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => payload });
	if (!response) throw new Error(`Unhandled ${path}`);
	return { status: response.status, body: await response.json() };
};

test("unit test jobs compute from supplied pipeline and persist their cancellation", async () => {
	const input = { type: "pipelineUnitTest", pipelineUnitTest: { pipeline: { transforms: [], targets: [] }, tests: [{ id: "first" }], testData: [] } };
	const started = await call("/unit-test-run/request", input);
	expect(started.status).toBe(200);
	const jobId = started.body.result.success.jobId;
	expect(jobId).toBeString();
	const result = await call("/unit-test-run/result", { jobId });
	expect(result.body.result.success.pipelineUnitTest.result[0].testId).toBe("first");
	const next = await call("/unit-test-run/request", { ...input, pipelineUnitTest: { ...input.pipelineUnitTest, tests: [{ id: "second" }] } });
	expect((await call("/unit-test-run/result", { jobId: next.body.result.success.jobId })).body.result.success.pipelineUnitTest.result[0].testId).toBe("second");
	expect((await call("/unit-test-run/cancel", { jobId })).status).toBe(200);
	expect((await call("/unit-test-run/result", { jobId })).body.result).toEqual({ type: "error", error: { message: "Canceled" } });
	expect((await call("/unit-test-run/result", { jobId: "nonexistent" })).status).toBe(404);
	const url = new URL("http://localhost/eddie/api/unit-test-run/result");
	const viaClient = await eddie.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({ jobId: next.body.result.success.jobId }) });
	expect((await viaClient?.json()).result.success.pipelineUnitTest.result[0].testId).toBe("second");
});

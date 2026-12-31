import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { conjureRequest } from "./helpers/conjure-request";

const call = (method: string, path: string, body?: unknown) =>
	conjureRequest(method, `/data-health/api${path}`, body);

test("a rejected cross-job publish leaves the run and both job summaries intact", async () => {
	const registration = `ri.data-health.main.registration.${crypto.randomUUID()}`;
	const job = `ri.build2.main.job.${crypto.randomUUID()}`;
	const other = `ri.build2.main.job.${crypto.randomUUID()}`;
	const publish = (jobRid: string, body: unknown) =>
		call("POST", `/code-checks/results/registrationRid/${registration}/jobRid/${jobRid}`, body);
	const response = await publish(job, { results: [{ name: "row count", status: "FAILED" }] });
	expect(response.status).toBe(200);
	const run = await response.json();
	expect(run).toMatchObject({ jobRid: job, registrationRid: registration, status: "FAILED" });
	expect((await publish(other, { runRid: run.runRid, status: "PASSED" })).status).toBe(409);
	expect(await (await call("GET", `/code-checks/results/runRid/${run.runRid}`)).json()).toEqual(run);
	expect(await (await call("POST", "/code-checks/results/batch/runs", { runRids: [run.runRid, "missing"] })).json()).toEqual({
		resultsByRun: { [run.runRid]: run },
	});
	expect(await (await call("POST", "/code-checks/results/batch/jobs/summaries", { jobRids: [job, other] })).json()).toEqual({
		latestRunSummariesByJob: {
			[job]: { status: "FAILED", total: 1, failed: 1, passed: 0 },
			[other]: { status: "UNKNOWN", total: 0, failed: 0, passed: 0 },
		},
	});
	const replacement = await publish(job, { runRid: run.runRid, results: [{ name: "row count", status: "PASSED" }] });
	expect(replacement.status).toBe(200);
	const updated = await replacement.json();
	expect(updated.status).toBe("PASSED");
	const read = await call("GET", `/code-checks/results/runRid/${run.runRid}`);
	expect(read.status).toBe(200);
	expect(await read.json()).toEqual(updated);
	const batch = await call("POST", "/code-checks/results/batch/runs", [run.runRid]);
	expect(batch.status).toBe(200);
	expect(await batch.json()).toEqual({ resultsByRun: { [run.runRid]: updated } });
	const summary = await call("POST", "/code-checks/results/batch/jobs/summaries", [job]);
	expect(summary.status).toBe(200);
	expect(await summary.json()).toEqual({ latestRunSummariesByJob: { [job]: { status: "PASSED", total: 1, passed: 1, failed: 0 } } });
	const stored = await kvGet<{ codeCheckResults: { runRid: string; status: string }[] }>("data-health", "state");
	expect(stored?.codeCheckResults.filter((item) => item.runRid === run.runRid)).toMatchObject([{ status: "PASSED" }]);
	const independent = await publish(other, { results: [{ name: "schema", status: "FAILED" }] });
	expect(independent.status).toBe(200);
	const independentRun = await independent.json();
	expect(independentRun.runRid).not.toBe(run.runRid);
	const independentRead = await call("GET", `/code-checks/results/runRid/${independentRun.runRid}`);
	expect(independentRead.status).toBe(200);
	expect(await independentRead.json()).toEqual(independentRun);
	const bothRuns = await call("POST", "/code-checks/results/batch/runs", { runRids: [independentRun.runRid, run.runRid] });
	expect(bothRuns.status).toBe(200);
	expect(await bothRuns.json()).toEqual({ resultsByRun: { [run.runRid]: updated, [independentRun.runRid]: independentRun } });
	const combined = await call("POST", "/code-checks/results/batch/jobs/summaries", { jobRids: [job, other] });
	expect(combined.status).toBe(200);
	expect(await combined.json()).toEqual({ latestRunSummariesByJob: {
		[job]: { status: "PASSED", total: 1, passed: 1, failed: 0 },
		[other]: { status: "FAILED", total: 1, passed: 0, failed: 1 },
	} });
});

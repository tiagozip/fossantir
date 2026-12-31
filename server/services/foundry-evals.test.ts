import { describe, expect, test } from "bun:test";
import { kvGet } from "../db";
import type { Ctx } from "../router";
import build2 from "./build2";
import foundryEvals from "./foundry-evals";
import { viewedResources } from "./people";

const call = async (
	service: { handle: (ctx: Ctx) => Promise<Response | undefined> | Response | undefined },
	method: string,
	path: string,
	body?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const res = await service.handle({
		path,
		url,
		method,
		req: new Request(url, {
			method,
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
		body: async () => body ?? {},
	});
	expect(res).toBeDefined();
	if (!res) throw new Error(`Unhandled ${method} ${path}`);
	return {
		status: res.status,
		data: (await res.json()) as Record<string, any>,
	};
};

describe("foundry-evals service", () => {
	test("creates, runs live and full executions, records build2 job report, and serves history, summary, testCases, and report", async () => {
		const created = await call(
			foundryEvals,
			"PUT",
			"/foundry-evals/api/evals/config/v2/create",
			{
				evaluationSuite: {
					testCases: {
						providedParametersSchema: [
							{ id: "prompt", name: "Prompt", type: { type: "string" } },
						],
						testCaseDefinitions: [
							{
								type: "static",
								static: {
									id: "tc-pass",
									displayName: "Greeting prompt",
									providedParameterValues: {
										prompt: { type: "string", string: { value: "hello" } },
									},
								},
							},
							{
								type: "static",
								static: {
									id: "tc-fail",
									displayName: "Failing prompt",
									providedParameterValues: {
										prompt: { type: "string", string: { value: "bad" } },
										shouldFail: { type: "boolean", boolean: { value: true } },
									},
								},
							},
						],
					},
					metrics: {
						userDefined: [
							{
								id: "metric-exact",
								name: "Exact Match",
								metricType: "boolean",
							},
						],
					},
					executionTargets: [
						{
							rid: "ri.eddie.main.logic.demo",
							type: "logic",
							locator: {
								rid: "ri.eddie.main.logic.demo",
								versionId: "0.0.1",
								functionId: "evaluate",
							},
						},
					],
				},
			},
		);
		expect(created.status).toBe(200);
		const suiteRid = created.data.success.rid as string;
		expect(suiteRid).toStartWith("ri.foundry-evals.main.evaluation-suite.");
		expect(viewedResources.has(suiteRid)).toBe(true);

		const versionGet = await call(
			foundryEvals,
			"PUT",
			"/foundry-evals/api/evals/config/v2/version/get",
			{ evaluationSuiteRid: suiteRid },
		);
		expect(versionGet.status).toBe(200);
		expect(versionGet.data.evaluationSuite.rid).toBe(suiteRid);
		expect(versionGet.data.evaluationSuite.version).toBe(1);
		expect(versionGet.data.evaluationSuite.evaluationSuite.metrics).toHaveLength(
			1,
		);

		const batchGet = await call(
			foundryEvals,
			"PUT",
			"/foundry-evals/api/evals/config/v2/get",
			{ requests: [{ rid: suiteRid }] },
		);
		expect(batchGet.status).toBe(200);
		expect(
			batchGet.data.evaluationSuites[suiteRid].evaluationSuite.executionBackend
				.type,
		).toBe("evals");

		const targetSuites = await call(
			foundryEvals,
			"PUT",
			"/foundry-evals/api/evals/config/v2/target/get-evaluation-suites",
			{
				linkedTarget: {
					functionId: "evaluate",
					versionId: "0.0.1",
					rid: "ri.eddie.main.logic.demo",
				},
			},
		);
		expect(targetSuites.status).toBe(200);
		expect(targetSuites.data.evaluationSuiteRids).toContain(suiteRid);

		const check = await call(
			foundryEvals,
			"PUT",
			"/foundry-evals/api/evals/config/v1/check",
			{ rid: suiteRid },
		);
		expect(check.status).toBe(200);
		expect(check.data.errors).toEqual([]);
		expect(check.data.warnings).toEqual([]);

		const invalidCheck = await call(
			foundryEvals,
			"PUT",
			"/foundry-evals/api/evals/config/v1/check",
			{ evaluationSuite: { executionTargets: [], metrics: [] } },
		);
		expect(invalidCheck.status).toBe(200);
		expect(invalidCheck.data.errors).toContainEqual(
			expect.objectContaining({ path: "executionTargets" }),
		);
		expect(invalidCheck.data.warnings).toContainEqual(
			expect.objectContaining({ path: "testCases.testCaseDefinitions" }),
		);

		const scope = await call(
			foundryEvals,
			"PUT",
			`/foundry-evals/api/evals/execute/v3/${encodeURIComponent(suiteRid)}/suggestedExecutionScope`,
			{ executionTargets: [] },
		);
		expect(scope.status).toBe(200);
		expect(scope.data.suggestedScopeItems).toContainEqual(
			expect.objectContaining({
				reason: "executionTarget",
				projectScopedSupport: { type: "supported", supported: {} },
			}),
		);
		expect(scope.data.suggestedScopeItems[0].resource.type).toBe("logic");

		const live = await call(
			foundryEvals,
			"PUT",
			`/foundry-evals/api/evals/execute/v2/${encodeURIComponent(suiteRid)}/runLive`,
			{
				testCasesToRun: [
					{
						id: "tc-live",
						displayName: "Live test case",
						providedParameterValues: {
							prompt: "live hello",
						},
					},
				],
			},
		);
		expect(live.status).toBe(200);
		expect(live.data.result.testCaseExecutionResults).toHaveLength(1);
		expect(live.data.result.testCaseExecutionResults[0].testCaseId).toBe(
			"tc-live",
		);
		expect(live.data.result.testCaseExecutionResults[0].details.type).toBe(
			"success",
		);

		const run = await call(
			foundryEvals,
			"PUT",
			`/foundry-evals/api/evals/execute/v3/${encodeURIComponent(suiteRid)}/run`,
			{
				executionDisplayName: "Initial suite run",
				reportMetadata: { environment: "ci" },
			},
		);
		expect(run.status).toBe(200);
		expect(run.data.executionId).toStartWith("exec-");
		expect(run.data.buildRid).toStartWith("ri.build2.main.build.");
		expect(run.data.jobRid).toStartWith("ri.build2.main.job.");

		const jobReport = await call(
			build2,
			"GET",
			`/build2/api/info/jobs3/${encodeURIComponent(run.data.jobRid)}`,
		);
		expect(jobReport.status).toBe(200);
		expect(jobReport.data.jobStatus).toBe("SUCCEEDED");
		expect(JSON.parse(jobReport.data.jobDetails)).toEqual({
			type: "noErrors",
			noErrors: {},
		});

		const history = await call(
			foundryEvals,
			"PUT",
			`/foundry-evals/api/evals/execute/v3/${encodeURIComponent(suiteRid)}/history`,
			{},
		);
		expect(history.status).toBe(200);
		expect(history.data.executionsPage).toHaveLength(1);
		expect(
			history.data.executionsPage[0].permissionGranted.executionMetadata
				.executionId,
		).toBe(run.data.executionId);
		expect(
			history.data.executionsPage[0].permissionGranted.testCaseAggregations
				.outcomeCounts.outcomeCounts,
		).toEqual({
			PASS: 1,
			FAIL: 1,
			ERROR: 0,
			NEUTRAL: 0,
		});

		const summary = await call(
			foundryEvals,
			"PUT",
			`/foundry-evals/api/evals/execute/execution/${encodeURIComponent(suiteRid)}/summary`,
			{ executionId: run.data.executionId },
		);
		expect(summary.status).toBe(200);
		expect(
			summary.data.summary.permissionGranted.executionMetadata
				.executionDisplayName,
		).toBe("Initial suite run");

		const testCases = await call(
			foundryEvals,
			"PUT",
			`/foundry-evals/api/evals/execute/v3/execution/${encodeURIComponent(suiteRid)}/testCases`,
			{ executionId: run.data.executionId },
		);
		expect(testCases.status).toBe(200);
		expect(testCases.data.testCaseResults).toHaveLength(2);
		expect(testCases.data.testCaseExecutionResults).toHaveLength(2);

		const report = await call(
			foundryEvals,
			"PUT",
			`/foundry-evals/api/evals/execute/${encodeURIComponent(suiteRid)}/report/${encodeURIComponent(run.data.executionId)}`,
			{},
		);
		expect(report.status).toBe(200);
		expect(report.data.executionId).toBe(run.data.executionId);

		const storedExecutions = await kvGet<{ executionId: string }[]>(
			"foundry-evals",
			"executions",
		);
		expect(
			storedExecutions?.some((e) => e.executionId === run.data.executionId),
		).toBe(true);
	});
});

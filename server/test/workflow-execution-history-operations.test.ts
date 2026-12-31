import { expect, test } from "bun:test";
import workflowBuilder, { tickWorkflows } from "../services/workflow-builder";
import { operationRequest } from "./operation-request";

const call = (path: string, input: unknown, method = "POST") => operationRequest(workflowBuilder, path, method, input);

test("execution logs describe a real failed run and exclude unrelated ids", async () => {
	const { workflowMetadata: { rid } } = await call("/workflow", { name: "Log test" });
	await call(`/workflow/${rid}/branch/commit`, { branch: { type: "main" }, snapshot: {
		definition: { arguments: {}, sharedGroupedTransforms: [], triggerAndLogic: [{
			trigger: { instantiatedTransform: { id: "timer", transformId: "scheduledExecution", arguments: {
				cronExpression: { type: "primitive", primitive: { type: "literal", literal: { type: "string", string: { value: "0 * * * *" } } } },
			} } },
			logic: { instantiatedTransforms: [{ id: "bad", transformId: "missing-transform", arguments: {} }] },
		}] }, display: { nodes: [], watchlists: [] },
	} });
	await call(`/workflow/release/${rid}`, { version: "1.0.0" });
	await tickWorkflows(new Date(Date.now() + 3600_000));
	const { executions } = await call("/workflow/execution-history/executions", { workflowRid: rid, triggerId: "timer" }, "PUT");
	expect(executions).toHaveLength(1);
	const { logs } = await call("/workflow/execution-history/logs", { workflowRid: rid, foundryTraceId: executions[0].observabilityMetadata.foundryTraceId }, "PUT");
	expect(logs[0].message).toBe("Started trigger timer");
	expect(logs.some((log: { level: string; message: string }) => log.level === "ERROR" && log.message.includes("bad"))).toBe(true);
	expect(await call("/workflow/execution-history/logs", { workflowRid: rid, executionId: "unknown" }, "PUT")).toEqual({ logs: [] });
});

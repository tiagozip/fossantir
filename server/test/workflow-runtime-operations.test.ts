import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { emitObjectEdit, flushObjectEdits } from "../lib/object-changes";
import workflowBuilder, { tickWorkflows } from "../services/workflow-builder";
import { operationRequest } from "./operation-request";

const call = (path: string, method = "GET", input?: unknown, status = 200) =>
	operationRequest(workflowBuilder, path, method, input, status);

const literal = (value: string) => ({
	type: "primitive",
	primitive: { type: "literal", literal: { type: "string", string: { value } } },
});

const scheduled = (transforms: unknown[], cron = "0 * * * *") => ({
	definition: {
		arguments: {},
		sharedGroupedTransforms: [],
		triggerAndLogic: [
			{
				trigger: {
					instantiatedTransform: {
						id: "timer",
						transformId: "scheduledExecution",
						arguments: { cronExpression: literal(cron) },
					},
				},
				logic: { instantiatedTransforms: transforms, innerGroupedTransforms: [] },
			},
		],
	},
	display: { nodes: [], watchlists: [] },
});

const objectAdded = {
	definition: {
		arguments: {},
		sharedGroupedTransforms: [],
		triggerAndLogic: [
			{
				trigger: {
					instantiatedTransform: {
						id: "added",
						transformId: "whenObjectAddedToObjectSetExecutePerObject",
						arguments: {
							objectSet: { type: "primitive", primitive: { type: "objectSet", objectSet: { objectType: "opsTicket" } } },
						},
					},
				},
				logic: { instantiatedTransforms: [], innerGroupedTransforms: [] },
			},
		],
	},
	display: { nodes: [], watchlists: [] },
};

const created = async (name: string) => (await call("/workflow", "POST", { name })).workflowMetadata.rid as string;

const commit = async (rid: string, snapshot: unknown) =>
	(await call(`/workflow/${rid}/branch/commit`, "POST", { branch: { type: "main" }, snapshot, message: "edit" })).data.headCommit
		.metadata.hash as string;

test("checks validate the submitted snapshot and the releasable branch head", async () => {
	const rid = await created("Checks");
	const good = scheduled([{ id: "echo", transformId: "literalIdentity", arguments: { literal: literal("hi") } }]);
	const bad = scheduled([{ id: "broken", transformId: "unknownTransform", arguments: {} }], "not cron");
	const draft = await call(`/workflow/checks/${rid}/check`, "POST", { branch: { type: "main" }, snapshot: bad });
	expect(draft.result.type).toBe("error");
	expect(draft.result.error.transforms.broken.error.errors[0].type).toBe("transformNotFound");
	expect(draft.result.error.transforms.timer.error.errors[0].generic.message).toContain("not cron");
	expect((await call(`/workflow/checks/${rid}/check`, "POST", { branch: { type: "main" }, snapshot: good })).result.type).toBe("success");
	expect((await call(`/workflow/checks/${rid}/check-releasable`, "POST", { branch: { type: "main" } })).result.success.transforms).toEqual({});
	await commit(rid, bad);
	const releasable = await call(`/workflow/checks/${rid}/check-releasable`, "POST", { branch: { type: "main" }, snapshot: good });
	expect(releasable.result.type).toBe("error");
	expect(Object.keys(releasable.result.error.transforms).sort()).toEqual(["broken", "timer"]);
});

test("releases are versioned, readable and drive the latest version", async () => {
	const rid = await created("Releases");
	expect(await call(`/workflow/release/latestVersion/${rid}`, "PUT", { branch: { type: "main" } })).toEqual({});
	const first = await commit(rid, scheduled([]));
	const released = await call(`/workflow/release/async/${rid}`, "POST", { version: "1.0.0", branch: { type: "main" }, expectedHead: first });
	expect(released.release).toMatchObject({ version: "1.0.0", commitHash: first });
	const second = await commit(rid, scheduled([{ id: "echo", transformId: "literalIdentity", arguments: { literal: literal("x") } }]));
	await call(`/workflow/release/async/${rid}`, "POST", { version: "1.0.1", branch: { type: "main" }, expectedHead: first }, 409);
	await call(`/workflow/release/async/${rid}`, "POST", { version: "1.0.1", branch: { type: "main" }, expectedHead: second });
	await call(`/workflow/release/async/${rid}`, "POST", { version: "1.0.0", branch: { type: "main" } }, 409);
	expect((await call(`/workflow/release/latestVersion/${rid}`, "PUT", {})).latestVersion).toBe("1.0.1");
	expect((await call(`/workflow/release/${rid}/1.0.0`)).release.commitHash).toBe(first);
	expect((await call(`/workflow/release/${rid}/1.0.1`)).release.commitHash).toBe(second);
	await call(`/workflow/release/${rid}/9.9.9`, "GET", undefined, 404);
});

test("pausing a trigger stops scheduled runs and execution details resolve recorded runs", async () => {
	const rid = await created("Operator");
	await commit(rid, scheduled([{ id: "echo", transformId: "literalIdentity", arguments: { literal: literal("x") } }]));
	await call(`/workflow/release/async/${rid}`, "POST", { version: "1.0.0" });
	expect(await call(`/workflow/operator/${rid}/pause-trigger`, "POST", { triggerId: "timer", paused: true })).toEqual({});
	const state = await kvGet<{ workflows: Array<[string, { pausedTriggers: Record<string, boolean> }]> | Record<string, { pausedTriggers: Record<string, boolean> }> }>("workflow-builder", "state");
	expect(JSON.stringify(state)).toContain('"timer":true');
	await tickWorkflows(new Date(Date.now() + 2 * 3600_000));
	expect((await call("/workflow/execution-history/executions", "PUT", { workflowRid: rid, triggerId: "timer" })).executions).toEqual([]);
	await call(`/workflow/operator/${rid}/pause-trigger`, "POST", { triggerId: "timer", paused: false });
	await tickWorkflows(new Date(Date.now() + 4 * 3600_000));
	const { executions } = await call("/workflow/execution-history/executions", "PUT", { workflowRid: rid, triggerId: "timer" });
	expect(executions).toHaveLength(1);
	const traceId = executions[0].observabilityMetadata.foundryTraceId;
	const details = await call("/workflow/execution-history/execution-details", "PUT", { workflowRid: rid, triggerId: "timer", foundryTraceId: traceId });
	expect(details.logicExecutionId).toBe(executions[0].observabilityMetadata.logicExecutionId.available);
	expect(await call("/workflow/execution-history/execution-details", "PUT", { workflowRid: rid, foundryTraceId: "missing" })).toEqual({});
	await call("/workflow/operator/ri.workflow-builder.main.workflow.missing/pause-trigger", "POST", { triggerId: "timer", paused: true }, 404);
});

test("latest object runs keep the newest run per object since the start time", async () => {
	const rid = await created("Object runs");
	await commit(rid, objectAdded);
	await call(`/workflow/release/async/${rid}`, "POST", { version: "1.0.0" });
	const objectRid = (id: string) => `ri.phonograph2-objects.main.object.${id}`;
	for (const id of ["ops-a", "ops-b"])
		await emitObjectEdit({
			kind: "create",
			typeId: "opsTicket",
			typeRid: "ri.ontology.main.object-type.ops-ticket",
			primaryKey: id,
			primaryKeyField: "id",
			objectRid: objectRid(id),
			before: null,
			after: { id },
		});
	await flushObjectEdits();
	const since = new Date(Date.now() - 60_000).toISOString();
	const latest = await call("/workflow/execution-history/latest-object-runs", "PUT", { workflowRid: rid, triggerId: "added", startTime: since });
	expect(latest.objects.map((object: { objectRid: string }) => object.objectRid).sort()).toEqual([objectRid("ops-a"), objectRid("ops-b")]);
	expect(latest.objects.every((object: { status: string }) => object.status === "SUCCESS")).toBe(true);
	expect((await call("/workflow/execution-history/latest-object-runs", "PUT", { workflowRid: rid, triggerId: "other", startTime: since })).objects).toEqual([]);
});

import { expect, test } from "bun:test";
import "./setup";
import { migrate } from "../db";
import flow from "../services/flow";
import objectSentinel from "../services/object-sentinel";
import type { Ctx, Service } from "../router";

await migrate();

const call = async (
	service: Service,
	path: string,
	method = "GET",
	input: unknown = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const res = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => input,
	} satisfies Ctx);
	expect(res).toBeDefined();
	return res as Response;
};

test("flow crud and run history round-trips through postgres", async () => {
	const created = await call(flow, "/flow/api/flows", "POST", {
		name: "nightly sync",
		description: "copies the dataset",
		graph: {
			nodes: [{ id: "when", name: "On update" }, { id: "then", name: "Notify" }],
			edges: [{ from: "when", to: "then" }],
		},
	});
	expect(created.status).toBe(200);
	const body = await created.json();
	expect(body.rid).toStartWith("ri.flow.main.flow.");
	expect(body.status).toBe("ACTIVE");
	const rid = encodeURIComponent(body.rid);

	const listed = await (await call(flow, "/flow/api/flows")).json();
	expect(listed.flows.map((value: { rid: string }) => value.rid)).toContain(
		body.rid,
	);
	expect(listed.nextPageToken).toBeNull();

	const empty = await (await call(flow, `/flow/api/flows/${rid}/runs`)).json();
	expect(empty).toEqual({ runs: [], nextPageToken: null });

	const run = await (
		await call(flow, `/flow/api/flows/${rid}/runs`, "POST")
	).json();
	expect(run.rid).toStartWith("ri.flow.main.run.");
	expect(run.status.type).toBe("success");
	expect(run.status.success.endTime).toBeString();
	expect(run.steps.map((step: { nodeId: string }) => step.nodeId)).toEqual([
		"when",
		"then",
	]);
	expect(run.observabilityMetadata.logicExecutionId.type).toBe("available");
	expect(run.isManualExecution).toBe(true);

	const runs = await (await call(flow, `/flow/api/flows/${rid}/runs`)).json();
	expect(runs.runs).toHaveLength(1);
	expect(runs.runs[0].rid).toBe(run.rid);

	const detail = await (
		await call(flow, `/flow/api/flows/${rid}/runs/${encodeURIComponent(run.rid)}`)
	).json();
	expect(detail.rid).toBe(run.rid);

	const paused = await (
		await call(flow, `/flow/api/flows/${rid}`, "PUT", { status: "PAUSED" })
	).json();
	expect(paused.status).toBe("PAUSED");
	const blocked = await call(flow, `/flow/api/flows/${rid}/runs`, "POST");
	expect(blocked.status).toBe(400);
	expect((await blocked.json()).errorName).toBe("Flow:FlowIsPaused");

	const deleted = await call(flow, `/flow/api/flows/${rid}`, "DELETE");
	expect(deleted.status).toBe(200);
	const gone = await call(flow, `/flow/api/flows/${rid}`);
	expect(gone.status).toBe(404);
	expect((await gone.json()).errorName).toBe("Flow:FlowNotFound");
});

test("flow records failing nodes as failed runs and skips the rest", async () => {
	const body = await (
		await call(flow, "/flow/api/flows", "POST", {
			name: "broken",
			graph: {
				nodes: [
					{ id: "boom", type: "action", fails: true },
					{ id: "after", type: "notification" },
				],
				edges: [],
			},
		})
	).json();
	const rid = encodeURIComponent(body.rid);
	const run = await (
		await call(flow, `/flow/api/flows/${rid}/runs`, "POST")
	).json();
	expect(run.status.type).toBe("failure");
	expect(run.status.failure.errorDetails[0].safeMessage).toContain("boom");
	expect(run.status.failure.errorDetails[0].safeMessage).toContain("action");
	expect(run.steps[0].status).toBe("failure");
	expect(run.steps[1].status).toBe("skipped");
});

test("flow evaluates node semantics by type", async () => {
	const body = await (
		await call(flow, "/flow/api/flows", "POST", {
			name: "typed",
			graph: {
				nodes: [
					{ id: "gate", type: "condition", config: { when: true } },
					{
						id: "act",
						type: "action",
						config: {
							actionTypeRid: "ri.actions.main.action-type.x",
							parameters: { a: 1 },
						},
					},
					{
						id: "notify",
						type: "notification",
						config: { recipients: ["u1"] },
					},
					{ id: "explain", type: "llm", config: { model: "gpt" } },
				],
				edges: [],
			},
		})
	).json();
	const rid = encodeURIComponent(body.rid);
	const run = await (
		await call(flow, `/flow/api/flows/${rid}/runs`, "POST")
	).json();
	expect(run.status.type).toBe("success");
	const [gate, act, notify, explain] = run.steps;
	expect(gate.nodeType).toBe("condition");
	expect(gate.result).toEqual({ type: "condition", passed: true });
	expect(act.result.type).toBe("action");
	expect(act.result.actionTypeRid).toBe("ri.actions.main.action-type.x");
	expect(act.result.appliedActionRid).toStartWith("ri.actions.main.action.");
	expect(act.result.parameters).toEqual({ a: 1 });
	expect(notify.result.type).toBe("notification");
	expect(notify.result.notificationRid).toStartWith(
		"ri.notification.main.notification.",
	);
	expect(notify.result.recipients).toEqual(["u1"]);
	expect(explain.result.type).toBe("llm");
	expect(explain.result.model).toBe("gpt");
	expect(explain.result.completion).toBe("");
});

test("flow condition node evaluates a false guard", async () => {
	const body = await (
		await call(flow, "/flow/api/flows", "POST", {
			name: "guarded",
			graph: {
				nodes: [{ id: "gate", type: "condition", config: { when: false } }],
				edges: [],
			},
		})
	).json();
	const rid = encodeURIComponent(body.rid);
	const run = await (
		await call(flow, `/flow/api/flows/${rid}/runs`, "POST")
	).json();
	expect(run.status.type).toBe("success");
	expect(run.steps[0].result).toEqual({ type: "condition", passed: false });
});

test("flow automations list mirrors object-sentinel monitors", async () => {
	const before = await (await call(flow, "/flow/api/automations")).json();
	expect(before.automations).toBeArray();

	const created = await (
		await call(
			objectSentinel,
			"/object-sentinel/api/registry/v0/monitors",
			"POST",
			{
				name: "alert on new rows",
				logic: {},
				metadata: {},
				publishOnCreate: true,
			},
		)
	).json();
	const monitorRid = created.locator.rid;

	const after = await (await call(flow, "/flow/api/automations")).json();
	const found = after.automations.find(
		(value: { rid: string }) => value.rid === monitorRid,
	);
	expect(found).toBeDefined();
	expect(found.name).toBe("alert on new rows");
	expect(found.isPublished).toBe(true);
	expect(found.status).toBe("RUNNING");
	expect(found.lastRun.runRid).toBeString();
	expect(found.nextExecution.nextExecutionTime).toBeString();

	const filtered = await (
		await call(flow, "/flow/api/automations?search=alert%20on")
	).json();
	expect(
		filtered.automations.map((value: { rid: string }) => value.rid),
	).toContain(monitorRid);

	const single = await (
		await call(flow, `/flow/api/automations/${encodeURIComponent(monitorRid)}`)
	).json();
	expect(single.rid).toBe(monitorRid);

	const missing = await call(
		flow,
		"/flow/api/automations/ri.object-sentinel.main.monitor.nope",
	);
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe("Flow:AutomationNotFound");
});

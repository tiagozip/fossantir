import { expect, test } from "bun:test";
import orchestrator from "../services/orchestrator";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/orchestrator/api${path}`);
	const response = await orchestrator.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("execute starts a ledger the client can read back", async () => {
	const created = await (
		await call("POST", "/execution/execute", {
			onBehalfOf: "ri.multipass..user.u1",
			processSpec: {},
		})
	).json();
	const id = created.processExecutionId as string;
	expect(id.startsWith("ri.agent-engine..session.")).toBe(true);
	expect(created.consistencyKey.sequenceNumber).toBeGreaterThan(0);

	const state = await (
		await call("PUT", "/execution/state", {
			processExecutionId: id,
			consistencyKey: { processExecutionId: id, sequenceNumber: 0 },
		})
	).json();
	expect(state.type).toBe("upToDate");
	expect(state.upToDate.state.phase.type).toBe("running");
	expect(state.upToDate.consistencyKey.sequenceNumber).toBe(
		created.consistencyKey.sequenceNumber,
	);

	const events = await (
		await call("PUT", "/execution/events", {
			processExecutionId: id,
			consistencyKey: { processExecutionId: id, sequenceNumber: 0 },
			afterSequence: null,
			limit: 1000,
		})
	).json();
	expect(events.type).toBe("upToDate");
	expect(events.upToDate.events[0].event.type).toBe("sessionCreated");
	expect(events.upToDate.lastReadEventNumber).toBe(
		created.consistencyKey.sequenceNumber,
	);
});

test("state reports behind when the required version is ahead", async () => {
	const created = await (
		await call("POST", "/execution/execute", {})
	).json();
	const id = created.processExecutionId as string;

	const behind = await call("PUT", "/execution/state", {
		processExecutionId: id,
		consistencyKey: { processExecutionId: id, sequenceNumber: 99 },
	});
	expect(behind.status).toBe(200);
	expect((await behind.json()).type).toBe("behind");
});

test("completeSignals appends taskCompleted events and getResult finishes", async () => {
	const created = await (
		await call("POST", "/execution/execute", {})
	).json();
	const id = created.processExecutionId as string;

	await call("POST", "/execution/signals", {
		completedSignals: [
			{
				processExecutionId: id,
				signalId: "sig-1",
				payload: { json: { answer: 42 } },
			},
		],
	});

	const events = await (
		await call("PUT", "/execution/events", {
			processExecutionId: id,
			consistencyKey: { processExecutionId: id, sequenceNumber: 0 },
			afterSequence: created.consistencyKey.sequenceNumber,
			limit: 1000,
		})
	).json();
	const last = events.upToDate.events.at(-1);
	expect(last.event.type).toBe("taskCompleted");
	expect(last.event.taskCompleted.data.type).toBe("sessionEventHandled");
	expect(events.upToDate.lastReadEventNumber).toBe(
		events.upToDate.events[0].sequenceNumber,
	);

	const result = await (
		await call("PUT", "/execution/result", { processExecutionId: id })
	).json();
	expect(result.type).toBe("upToDate");
	expect(result.upToDate.result).toBe(null);
});

test("cancel and rerun transition the ledger phase", async () => {
	const created = await (
		await call("POST", "/execution/execute", {})
	).json();
	const id = created.processExecutionId as string;

	await call("PUT", `/execution/${id}/cancel`, {});
	const state = await (
		await call("PUT", "/execution/state", {
			processExecutionId: id,
			consistencyKey: { processExecutionId: id, sequenceNumber: 0 },
		})
	).json();
	expect(state.upToDate.state.phase.type).toBe("cancelled");

	await call("POST", `/execution/${id}/rerun`, {});
	const rerun = await (
		await call("PUT", "/execution/events", {
			processExecutionId: id,
			consistencyKey: { processExecutionId: id, sequenceNumber: 0 },
			afterSequence: null,
			limit: 1000,
		})
	).json();
	expect(rerun.upToDate.events[0].event.type).toBe("sessionCreated");
});

test("unknown endpoints and missing processes are rejected", async () => {
	expect((await call("GET", "/execution/state")).status).toBe(404);
	expect((await call("PUT", `/execution/ri.agent-engine..session.nope/cancel`, {})).status).toBe(404);
	const lost = await (
		await call("PUT", "/execution/result", { processExecutionId: "ri.agent-engine..session.missing" })
	).json();
	expect(lost.errorName).toBe("OrchestratorService:ProcessExecutionNotFound");
});

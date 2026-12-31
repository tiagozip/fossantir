import { currentUser } from "../lib/current-user";
import { endpointNotFound } from "../lib/conjure";
import { type Ctx, type Handler, json, type Service } from "../router";

const prefix = "/orchestrator/api";

type Process = {
	id: string;
	ownerId: string;
	version: number;
	phase: { type: string } & Record<string, unknown>;
	events: {
		event: Record<string, unknown>;
		sequenceNumber: number;
		eventTime: string;
	}[];
	result?: unknown;
	runtime?: FunctionRuntime;
};

type Outcome = {
	outcome: "completed" | "failed";
	data: unknown;
};

type FunctionRuntime = {
	startedAt: number;
	settle: () => Promise<Outcome | undefined>;
	cancel: () => void;
};

let functionProcessDelayMs = 1000;

export const setFunctionProcessDelay = (ms: number) => {
	functionProcessDelayMs = ms;
};

const processes = new Map<string, Process>();

const fail = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Record<string, unknown> = {},
) =>
	json(
		{
			errorCode,
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const notFound = (id: string) =>
	fail(404, "NOT_FOUND", "OrchestratorService:ProcessExecutionNotFound", {
		processExecutionId: id,
	});

const version = (p: Process) => ({
	processExecutionId: p.id,
	sequenceNumber: p.version,
});

const bump = (p: Process, event: Record<string, unknown>) => {
	p.version += 1;
	p.events.push({
		event,
		sequenceNumber: p.version,
		eventTime: new Date().toISOString(),
	});
};

const ensure = (id: string) => {
	let p = processes.get(id);
	if (!p) {
		p = { id, ownerId: currentUser().id, version: 0, phase: { type: "running", running: {} }, events: [] };
		processes.set(id, p);
		bump(p, { type: "sessionCreated", sessionCreated: { data: {} } });
	}
	return p;
};

const phase = (type: string, payload: Record<string, unknown> = {}) => ({
	type,
	[type]: payload,
});

const state = (p: Process) => ({ phase: p.phase });

const stateOf = (p: Process) =>
	json({
		type: "upToDate",
		upToDate: { consistencyKey: version(p), state: state(p) },
	});

const isBehind = (p: Process, input: Record<string, unknown>) => {
	const key = input.consistencyKey as { sequenceNumber?: number } | undefined;
	return p.version < Number(key?.sequenceNumber ?? 0);
};

const behind = (p: Process) =>
	json({ type: "behind", behind: { consistencyKey: version(p) } });

const eventsOf = (p: Process, afterSequence: number | null, limit: number) => {
	const start = Math.max(0, afterSequence ?? 0);
	const events = p.events
		.filter((entry) => entry.sequenceNumber > start)
		.slice(0, Math.max(1, limit));
	const last = events.at(-1)?.sequenceNumber ?? (afterSequence ?? 0);
	return json({
		type: "upToDate",
		upToDate: {
			events,
			consistencyKey: version(p),
			lastReadEventNumber: last,
		},
	});
};

export const registerFunctionProcess = (
	id: string,
	runtime: Omit<FunctionRuntime, "startedAt">,
) => {
	const p: Process = {
		id,
		ownerId: currentUser().id,
		version: 0,
		phase: { type: "running", running: {} },
		events: [],
		runtime: { ...runtime, startedAt: Date.now() },
	};
	processes.set(id, p);
	bump(p, { type: "processStarted", processStarted: {} });
	bump(p, {
		type: "invocationStarted",
		invocationStarted: { invocationId: `${id}.invocation.1` },
	});
};

const settle = async (p: Process) => {
	const runtime = p.runtime;
	if (!runtime || p.phase.type !== "running") return;
	if (Date.now() - runtime.startedAt < functionProcessDelayMs) return;
	const done = await runtime.settle();
	if (!done || p.phase.type !== "running") return;
	p.runtime = undefined;
	const invocationId = `${p.id}.invocation.1`;
	const { outcome, data } = done;
	if (outcome === "completed") {
		bump(p, {
			type: "invocationCompleted",
			invocationCompleted: { invocationId, data },
		});
		bump(p, { type: "processCompleted", processCompleted: { data } });
	} else {
		bump(p, {
			type: "invocationFailed",
			invocationFailed: { invocationId, data },
		});
		bump(p, { type: "processFailed", processFailed: { data } });
	}
	p.phase = phase(outcome, {});
	p.result = data;
};

const completeSignals = (body: Record<string, unknown>) => {
	const signals = Array.isArray(body.completedSignals)
		? (body.completedSignals as Record<string, unknown>[])
		: [];
	for (const signal of signals) {
		if (!signal || typeof signal.processExecutionId !== "string") continue;
		const p = ensure(String(signal.processExecutionId));
		const payload = signal.payload ?? {};
		bump(p, {
			type: "taskCompleted",
			taskCompleted: {
				data: { type: "sessionEventHandled", sessionEventHandled: payload },
			},
		});
	}
	return json({});
};

const execute = () => {
	const id = `ri.agent-engine..session.${crypto.randomUUID()}`;
	const p = ensure(id);
	return json({ processExecutionId: id, consistencyKey: version(p) });
};

const getResult = async (body: Record<string, unknown>) => {
	const id = String(body.processExecutionId ?? "");
	if (!id) return fail(400, "INVALID_ARGUMENT", "Default:InvalidArgument", {});
	const p = processes.get(id);
	if (!p) return notFound(id);
	await settle(p);
	return json({
		type: "upToDate",
		upToDate: { consistencyKey: version(p), result: p.result ?? null },
	});
};

const cancel = (id: string) => {
	const p = processes.get(id);
	if (!p) return notFound(id);
	if (p.phase.type !== "running") return json({});
	if (p.runtime) {
		p.runtime.cancel();
		p.runtime = undefined;
		const invocationId = `${p.id}.invocation.1`;
		bump(p, {
			type: "invocationCancelled",
			invocationCancelled: { invocationId },
		});
	}
	p.phase = phase("cancelled", {});
	bump(p, { type: "cancelConfirmed", cancelConfirmed: {} });
	return json({});
};

const rerun = (id: string) => {
	const p = processes.get(id);
	if (!p) return notFound(id);
	p.phase = phase("running", {});
	p.events = [];
	p.version = 0;
	bump(p, { type: "sessionCreated", sessionCreated: { data: {} } });
	return json({});
};

const route: Handler = async ({ path, method, body }) => {
	const rest = path.slice(prefix.length);
	const parts = rest.split("/").filter(Boolean);
	const payload = ["GET", "DELETE"].includes(method) ? {} : await body();
	const input = (payload ?? {}) as Record<string, unknown>;
	const canAccess = (id: string) => {
		const process = processes.get(id);
		return process && (process.ownerId === currentUser().id || currentUser().isAdmin);
	};
	if (rest === "/execution/signals" && method === "POST") {
		const signals = Array.isArray(input.completedSignals) ? input.completedSignals : [];
		for (const signal of signals) {
			if (typeof signal?.processExecutionId !== "string") continue;
			if (!canAccess(signal.processExecutionId)) return notFound(signal.processExecutionId);
		}
	}
	if (["/execution/state", "/execution/events", "/execution/result"].includes(rest) && method === "PUT") {
		const id = String(input.processExecutionId ?? "");
		if (id && !canAccess(id)) return notFound(id);
	}
	if (parts[0] === "execution" && parts.length === 3 &&
		((parts[2] === "cancel" && method === "PUT") || (parts[2] === "rerun" && method === "POST"))) {
		const id = decodeURIComponent(parts[1]);
		if (!canAccess(id)) return notFound(id);
	}

	if (rest === "/execution/signals" && method === "POST")
		return completeSignals(input);
	if (rest === "/execution/execute" && method === "POST") return execute();
	if (rest === "/execution/state" && method === "PUT") {
		const id = String(input.processExecutionId ?? "");
		if (!id) return fail(400, "INVALID_ARGUMENT", "Default:InvalidArgument", {});
		const p = ensure(id);
		await settle(p);
		return isBehind(p, input) ? behind(p) : stateOf(p);
	}
	if (rest === "/execution/events" && method === "PUT") {
		const id = String(input.processExecutionId ?? "");
		if (!id) return fail(400, "INVALID_ARGUMENT", "Default:InvalidArgument", {});
		const after =
			input.afterSequence == null
				? null
				: Math.max(0, Number(input.afterSequence));
		const p = ensure(id);
		await settle(p);
		if (isBehind(p, input)) return behind(p);
		return eventsOf(
			p,
			after,
			Math.max(1, Number(input.limit) || 1000),
		);
	}
	if (rest === "/execution/result" && method === "PUT") return getResult(input);

	if (parts[0] === "execution" && parts.length === 3) {
		const id = decodeURIComponent(parts[1]);
		if (parts[2] === "cancel" && method === "PUT") return cancel(id);
		if (parts[2] === "rerun" && method === "POST") return rerun(id);
	}

	return undefined;
};

export default {
	name: "orchestrator",
	prefix,
	handle: async (ctx: Ctx) =>
		(await route(ctx)) ?? endpointNotFound("OrchestratorService", ctx.method, ctx.path),
} satisfies Service;

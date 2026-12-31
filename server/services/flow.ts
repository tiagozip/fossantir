import { kvGet, kvSet, pg } from "../db";
import { governedRid } from "../lib/access";
import { aipSettings } from "../lib/aip-settings";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { me, now } from "../lib/store";
import { json, type Service } from "../router";
import { automationSummaries } from "./object-sentinel";
import workflowBuilder, { handleWriteMode } from "./workflow-builder";

type QuickGraph = {
	rid: string;
	workflow: { nodes: unknown[] };
	layOutOnLoad: boolean;
	createdBy: string;
	createdAt: string;
};

type FlowNode = {
	id?: string;
	name?: string;
	fails?: boolean;
	type?: string;
	config?: Record<string, unknown>;
};

type Flow = {
	rid: string;
	name: string;
	description: string;
	status: "ACTIVE" | "PAUSED";
	graph: { nodes: FlowNode[]; edges: unknown[] };
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

type RunStatus =
	| { type: "success"; success: { endTime: string } }
	| {
			type: "failure";
			failure: {
				endTime: string;
				errorDetails: { safeMessage: string; unsafeMessage: string }[];
			};
		}
	| { type: "inProgress"; inProgress: Record<string, never> };

type Run = {
	id: string;
	rid: string;
	flowRid: string;
	startTime: string;
	status: RunStatus;
	isManualExecution: boolean;
	steps: {
		nodeId: string;
		name: string;
		nodeType: string;
		status: "success" | "failure" | "skipped";
		startTime: string;
		endTime: string;
		result: Record<string, unknown>;
	}[];
	observabilityMetadata: {
		triggerEventId: string;
		foundryTraceId: string;
		batchInstanceId: string | null;
		logicExecutionId: { type: "available"; available: string };
		triggeredBy: string;
	};
};

type WorkflowBuilderUserSettings = {
	edgeDisplayType:
		| { type: "corner"; corner: Record<string, never> }
		| { type: "curved"; curved: Record<string, never> };
	actionTypeInputObjectTypeEdgesDisplay: {
		type: "showOnSelection";
		showOnSelection: Record<string, never>;
	};
	linkedObjectTypeEdgesDisplay: {
		type: "showOnSelection";
		showOnSelection: Record<string, never>;
	};
	ontologySearchRestriction: {
		type: "resultsFromAllOntologies";
		resultsFromAllOntologies: Record<string, never>;
	};
};

const defaultUserSettings = (): WorkflowBuilderUserSettings => ({
	edgeDisplayType: { type: "corner", corner: {} },
	actionTypeInputObjectTypeEdgesDisplay: {
		type: "showOnSelection",
		showOnSelection: {},
	},
	linkedObjectTypeEdgesDisplay: {
		type: "showOnSelection",
		showOnSelection: {},
	},
	ontologySearchRestriction: {
		type: "resultsFromAllOntologies",
		resultsFromAllOntologies: {},
	},
});
const userSettingsKey = () => `user:${me.id}`;
const loadUserSettings = async () =>
	(await kvGet<WorkflowBuilderUserSettings>(
		"workflow-builder-user-settings",
		userSettingsKey(),
	)) ?? defaultUserSettings();

const page = <T>(items: T[], url: URL, key: string) => {
	const pageSize = Math.max(1, Number(url.searchParams.get("pageSize")) || 100);
	const offset = Math.max(0, Number(url.searchParams.get("pageToken")) || 0);
	const next =
		offset + pageSize < items.length ? String(offset + pageSize) : null;
	return json({
		[key]: items.slice(offset, offset + pageSize),
		nextPageToken: next,
	});
};

const normalizeGraph = (graph: Flow["graph"] | undefined) => ({
	nodes: Array.isArray(graph?.nodes) ? graph.nodes : [],
	edges: Array.isArray(graph?.edges) ? graph.edges : [],
});

const explainNodes = (input: unknown) => {
	const nodes = Array.isArray((input as { nodes?: unknown[] } | null)?.nodes)
		? (input as { nodes: unknown[] }).nodes
		: [];
	const labels = nodes.flatMap((node) => {
		if (!node || typeof node !== "object") return [];
		const value = node as Record<string, unknown>;
		if (value.type === "objectNode" && value.objectNode && typeof value.objectNode === "object")
			return [`read ${(value.objectNode as Record<string, unknown>).objectName ?? "an object"}`];
		if (value.type === "actionNode" && value.actionNode && typeof value.actionNode === "object")
			return [`apply ${(value.actionNode as Record<string, unknown>).actionName ?? "an action"}`];
		if (value.type === "workshopNode" && value.workshopNode && typeof value.workshopNode === "object")
			return [`run ${(value.workshopNode as Record<string, unknown>).workshopName ?? "a workshop"}`];
		return [];
	});
	if (!labels.length) return "This workflow has no explainable nodes yet.";
	const sequence = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", then ")}, and finally ${labels.at(-1)}`;
	return `This ${labels.length}-step workflow will ${sequence}.`;
};

const mine = (createdBy: unknown) => {
	const user = currentUser();
	return user.isAdmin || createdBy === user.id;
};

const loadFlow = async (rid: string) => {
	const rows = await pg`select flow from flow_flows where rid = ${rid}`;
	if (rows.length === 0) return undefined;
	const flow = rows[0].flow as Flow;
	return mine(flow.createdBy) ? flow : undefined;
};

const listFlows = async () =>
	(await pg`select flow from flow_flows order by created_at`)
		.map((row: { flow: Flow }) => row.flow)
		.filter((flow: Flow) => mine(flow.createdBy));

const listRuns = async (flowRid: string) =>
	(
		await pg`select run from flow_runs where flow_rid = ${flowRid} order by started_at desc`
	).map((row: { run: Run }) => row.run);

type StepOutcome = {
	status: "success" | "failure" | "skipped";
	result: Record<string, unknown>;
};

const stepOutcome = (
	node: FlowNode,
	context: Record<string, unknown>,
): StepOutcome => {
	if (node.fails)
		return {
			status: "failure",
			result: { type: "error", message: "node configured to fail" },
		};
	const config = node.config ?? {};
	switch (node.type) {
		case "condition": {
			const passed = config.when === undefined ? true : Boolean(config.when);
			return { status: "success", result: { type: "condition", passed } };
		}
		case "action":
			return {
				status: "success",
				result: {
					type: "action",
					actionTypeRid: config.actionTypeRid ?? null,
					appliedActionRid: `ri.actions.main.action.${crypto.randomUUID()}`,
					parameters: config.parameters ?? {},
				},
			};
		case "notification":
			return {
				status: "success",
				result: {
					type: "notification",
					notificationRid: `ri.notification.main.notification.${crypto.randomUUID()}`,
					recipients: config.recipients ?? [],
				},
			};
		case "llm":
			return {
				status: "success",
				result: {
					type: "llm",
					model: config.model ?? null,
					completion: "",
					note: "local llm evaluation is not configured",
				},
			};
		default:
			return {
				status: "success",
				result: { type: node.type ?? "noop", context: Object.keys(context) },
			};
	}
};

const execute = async (flow: Flow, input: Record<string, unknown>) => {
	const startTime = now();
	const runRid = `ri.flow.main.run.${crypto.randomUUID()}`;
	const context: Record<string, unknown> = {
		trigger: input.trigger ?? null,
	};
	let upstreamFailed = false;
	const steps = flow.graph.nodes.map((node, index) => {
		const nodeId = node.id ?? `node-${index}`;
		const at = new Date(
			new Date(startTime).getTime() + (index + 1) * 10,
		).toISOString();
		if (upstreamFailed)
			return {
				nodeId,
				name: node.name ?? nodeId,
				nodeType: node.type ?? "noop",
				status: "skipped" as const,
				startTime,
				endTime: at,
				result: { type: "skipped" },
			};
		const outcome = stepOutcome(node, context);
		if (outcome.status === "failure") upstreamFailed = true;
		else context[nodeId] = outcome.result;
		return {
			nodeId,
			name: node.name ?? nodeId,
			nodeType: node.type ?? "noop",
			status: outcome.status,
			startTime,
			endTime: at,
			result: outcome.result,
		};
	});
	const failed = steps.find((step) => step.status === "failure");
	const endTime = steps.at(-1)?.endTime ?? startTime;
	const run: Run = {
		id: runRid,
		rid: runRid,
		flowRid: flow.rid,
		startTime,
		status: failed
			? {
					type: "failure",
					failure: {
						endTime,
						errorDetails: [
							{
								safeMessage: `Flow ${failed.nodeType} node ${failed.nodeId} failed`,
								unsafeMessage:
									typeof (failed.result as { message?: unknown }).message ===
									"string"
										? `Flow ${failed.nodeType} node ${failed.nodeId} failed: ${(failed.result as { message: string }).message}`
										: `Flow ${failed.nodeType} node ${failed.nodeId} failed`,
							},
						],
					},
				}
			: { type: "success", success: { endTime } },
		isManualExecution: input.isManualExecution !== false,
		steps,
		observabilityMetadata: {
			triggerEventId: `ri.flow.main.trigger-event.${crypto.randomUUID()}`,
			foundryTraceId: crypto.randomUUID().replaceAll("-", ""),
			batchInstanceId: null,
			logicExecutionId: { type: "available", available: crypto.randomUUID() },
			triggeredBy: me.id,
		},
	};
	await pg`insert into flow_runs (rid, flow_rid, status, run) values (${runRid}, ${flow.rid}, ${run.status.type}, ${run as never})`;
	return run;
};

const notFound = (errorName: string, parameters: Record<string, string>) =>
	json(
		{
			errorName: `Flow:${errorName}`,
			errorCode: "NOT_FOUND",
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status: 404 },
	);

const svc: Service = {
	name: "flow",
	prefix: "/flow/api",
	handle: async ({ path, method, body, url, req }) => {
		const rest = path.slice("/flow/api".length);
		if (rest.startsWith("/work-builder/"))
			return workflowBuilder.handle({
				path: `${workflowBuilder.prefix}${rest}`,
				url,
				method,
				body,
				req,
			});

		const workState = rest.match(/^\/work-state\/([^/]+)\/([^/]+)$/);
		if (workState) {
			const key = `${workState[1]}/${workState[2]}`;
			if (!workState[1].startsWith("ri."))
				return invalidArgument(undefined, { workflowRid: workState[1] });
			const stored = await kvGet<{ stateVersion: string; createdBy?: string }>("flow-work-state", key);
			if (stored?.createdBy && !governedRid(workState[1]) && !mine(stored.createdBy))
				return permissionDenied();
			if (method === "GET") return json(stored ?? null);
			if (method === "DELETE") {
				await pg`delete from kv where namespace = 'flow-work-state' and key = ${key}`;
				return json(null);
			}
			if (method === "POST") {
				const input = (await body()) as { previousStateVersion?: string; workState?: unknown } | null;
				if (!input || !Object.hasOwn(input, "workState")) return invalidArgument();
				const previous = stored;
				if (input.previousStateVersion && previous?.stateVersion !== input.previousStateVersion)
					return json({ errorName: "WorkflowBuilder:WorkStateVersionConflict", parameters: {} }, 409);
				const saved = { workState: input.workState, stateVersion: crypto.randomUUID(), savedAt: now(), createdBy: me.id };
				await kvSet("flow-work-state", key, saved);
				return json(saved);
			}
		}

		if (rest.startsWith("/workflow-builder/"))
			return handleWriteMode(rest.slice("/workflow-builder/".length).split("/").filter(Boolean).map(decodeURIComponent), method, body, url);

		if (rest === "/workflow-builder-quick-graph" && method === "POST") {
			const req = (await body()) as {
				workflow?: { nodes?: unknown[] };
				layOutOnLoad?: boolean;
			};
			const id = crypto.randomUUID();
			await kvSet("flow-quick-graph", id, {
				rid: id,
				workflow: { nodes: req?.workflow?.nodes ?? [] },
				layOutOnLoad: req?.layOutOnLoad ?? true,
				createdBy: me.id,
				createdAt: now(),
			} satisfies QuickGraph);
			return json(id);
		}

		const qg = rest.match(/^\/workflow-builder-quick-graph\/([^/]+)$/);
		if (qg && method === "GET") {
			const graph = await kvGet<QuickGraph>("flow-quick-graph", qg[1]);
			if (!graph || !mine(graph.createdBy))
				return notFound("QuickGraphNotFound", { quickGraphId: qg[1] });
			return json({
				workflow: graph.workflow,
				layOutOnLoad: graph.layOutOnLoad,
			});
		}

		if (rest === "/workflow-builder-user-settings") {
			if (method === "GET") return json(await loadUserSettings());
			if (method === "PUT") {
				const userSettings = {
					...(await loadUserSettings()),
					...((await body()) ?? {}),
				};
				await kvSet(
					"workflow-builder-user-settings",
					userSettingsKey(),
					userSettings,
				);
				return json({});
			}
		}

		if (rest === "/aip-enabled" && method === "POST") {
			const { enabled } = (await kvGet<{ enabled: boolean }>("aip-settings", "state")) ?? await aipSettings();
			return json({ enabled, aipEnabled: enabled });
		}

		if (rest === "/explain" && method === "POST") {
			const description = explainNodes(await body());
			return json({ description, explanation: description, summary: description });
		}

		if (rest === "/automations" && method === "GET") {
			const search = url.searchParams.get("search")?.toLowerCase();
			const values = automationSummaries().filter(
				(automation) =>
					!search || automation.name.toLowerCase().includes(search),
			);
			return page(values, url, "automations");
		}

		const automation = rest.match(/^\/automations\/([^/]+)$/);
		if (automation && method === "GET") {
			const rid = decodeURIComponent(automation[1]);
			const found = automationSummaries().find((value) => value.rid === rid);
			if (!found) return notFound("AutomationNotFound", { automationRid: rid });
			return json(found);
		}

		if (rest === "/flows" && method === "GET")
			return page(await listFlows(), url, "flows");

		if (rest === "/flows" && method === "POST") {
			const req = (await body()) as Partial<Flow>;
			const ts = now();
			const flow: Flow = {
				rid: `ri.flow.main.flow.${crypto.randomUUID()}`,
				name: req?.name ?? "Untitled flow",
				description: req?.description ?? "",
				status: req?.status === "PAUSED" ? "PAUSED" : "ACTIVE",
				graph: normalizeGraph(req?.graph),
				createdBy: me.id,
				createdAt: ts,
				updatedAt: ts,
			};
			await pg`insert into flow_flows (rid, name, flow) values (${flow.rid}, ${flow.name}, ${flow as never})`;
			return json(flow);
		}

		const runDetail = rest.match(/^\/flows\/([^/]+)\/runs\/([^/]+)$/);
		if (runDetail && method === "GET") {
			const flowRid = decodeURIComponent(runDetail[1]);
			const runRid = decodeURIComponent(runDetail[2]);
			if (!(await loadFlow(flowRid))) return notFound("RunNotFound", { flowRid, runRid });
			const rows =
				await pg`select run from flow_runs where rid = ${runRid} and flow_rid = ${flowRid}`;
			if (rows.length === 0)
				return notFound("RunNotFound", { flowRid, runRid });
			return json(rows[0].run as Run);
		}

		const one = rest.match(/^\/flows\/([^/]+)(\/runs)?$/);
		if (!one) return undefined;
		const flowRid = decodeURIComponent(one[1]);
		const flow = await loadFlow(flowRid);

		if (one[2]) {
			if (!flow) return notFound("FlowNotFound", { flowRid });
			if (method === "GET") return page(await listRuns(flowRid), url, "runs");
			if (method === "POST") {
				if (flow.status === "PAUSED")
					return json(
						{
							errorName: "Flow:FlowIsPaused",
							errorCode: "INVALID_ARGUMENT",
							errorInstanceId: crypto.randomUUID(),
							parameters: { flowRid },
						},
						{ status: 400 },
					);
				return json(await execute(flow, (await body()) ?? {}));
			}
			return undefined;
		}

		if (method === "GET") {
			if (!flow) return notFound("FlowNotFound", { flowRid });
			return json(flow);
		}

		if (method === "PUT") {
			if (!flow) return notFound("FlowNotFound", { flowRid });
			const req = (await body()) as Partial<Flow>;
			const saved: Flow = {
				...flow,
				name: req?.name ?? flow.name,
				description: req?.description ?? flow.description,
				status: req?.status ?? flow.status,
				graph: req?.graph ? normalizeGraph(req.graph) : flow.graph,
				updatedAt: now(),
			};
			await pg`update flow_flows set name = ${saved.name}, flow = ${saved as never}, updated_at = now() where rid = ${flowRid}`;
			return json(saved);
		}

		if (method === "DELETE") {
			if (!flow) return notFound("FlowNotFound", { flowRid });
			await pg`delete from flow_flows where rid = ${flowRid}`;
			return json({});
		}

		return undefined;
	},
};

export default svc;

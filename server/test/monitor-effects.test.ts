import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { flushObjectEdits } from "../lib/object-changes";
import { files, resources, schemas, transactions } from "../lib/store";
import { appendRecords, registerStream } from "../lib/streams";
import type { Ctx, Service } from "../router";
import actions from "../services/objects-writeback";
import objectSetService, { loadObjectRows } from "../services/object-set-service";
import sentinel, {
	flushMonitorStreams,
	monitorEvents,
	monitors,
} from "../services/object-sentinel";
import { listNotifications } from "../services/notifications";

const call = async (
	service: Service,
	method: string,
	path: string,
	payload: unknown = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, {
			method,
			...(method === "GET" ? {} : { body: JSON.stringify(payload) }),
		}),
		body: async () => payload,
	} satisfies Ctx);
	if (!response) throw new Error(`no response for ${method} ${path}`);
	const text = await response.text();
	return {
		status: response.status,
		data: text ? JSON.parse(text) : undefined,
	};
};

const suffix = crypto.randomUUID().slice(0, 6);
const now = new Date().toISOString();

const seedType = (name: string) => {
	const rid = `ri.foundry.main.dataset.${name}`;
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: [
			{ name: "id", type: "STRING", nullable: false },
			{ name: "status", type: "STRING", nullable: true },
			{ name: "owner", type: "STRING", nullable: true },
		],
	});
	transactions.push({
		rid: `${rid}.txn1`,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: now,
		closedAt: now,
	});
	const content = "id,status,owner\na,open,ann\nb,closed,bob\n";
	files.push({
		datasetRid: rid,
		transactionRid: `${rid}.txn1`,
		path: "data.csv",
		sizeBytes: content.length,
		content,
	});
};

const apply = (kind: string, name: string, parameters: Record<string, unknown>) =>
	call(actions, "POST", "/actions/api/actionsV2", {
		actionTypeRid: `ri.actions.main.action-type.${kind}-${name}`,
		parameters,
	});

const objectSetOf = async (name: string) => {
	const created = await call(
		objectSetService,
		"POST",
		"/object-set-service/api/objectSets/temporary",
		{
			objectSet: {
				type: "filtered",
				filtered: {
					objectSet: { type: "base", base: { objectTypeId: name } },
					filter: {
						type: "exactMatch",
						exactMatch: { propertyId: "status", terms: ["open"] },
					},
				},
			},
		},
	);
	return created.data.objectSetRid as string;
};

test("staged actions list and review persisted monitor actions", async () => {
	const { stageMonitorAction } = await import("../lib/staged-actions");
	const { default: staged } = await import("../services/staged-actions");
	const name = `review_${suffix}`;
	seedType(name);
	const monitorRid = await createMonitor(addedLogic(await objectSetOf(name)), {});
	const source = {
		rid: `ri.actions.main.action-type.modify-${name}`,
		monitorEventId: crypto.randomUUID(),
		fromEffect: "review",
		triggeredBy: { type: "objects" as const, objects: [] },
	};
	const objectRid = `ri.phonograph2-objects.main.object.${name}.a`;
	const accepted = await stageMonitorAction(monitorRid, { ...source, parameters: { objectRid, owner: "reviewed" } });
	const rejected = await stageMonitorAction(monitorRid, { ...source, parameters: { objectRid, owner: "not applied" } });
	const list = (reviewStatus: string) => call(staged, "PUT", "/ai-fde/api/staged-actions/v0/staged-actions", { monitorRid, reviewStatus });
	expect((await list("OPEN")).data.stagedActions.map((action: { id: string }) => action.id)).toEqual([accepted, rejected]);
	expect((await call(staged, "PUT", "/ai-fde/api/staged-actions/v0/monitors-acceptStagedAction", { monitorRid, actionInReviewIds: [accepted] })).status).toBe(204);
	expect((await call(staged, "PUT", "/ai-fde/api/staged-actions/v0/monitors-rejectStagedAction", { monitorRid, actionInReviewIds: [rejected], reason: "Skip" })).status).toBe(204);
	expect((await list("OPEN")).data.stagedActions).toEqual([]);
	expect((await list("ACCEPTED")).data.stagedActions[0].id).toBe(accepted);
	expect((await list("REJECTED")).data.stagedActions[0].reviewData.rejectedReview.reviewMetadata.reason).toBe("Skip");
	expect((await loadObjectRows([objectRid])).get(objectRid)?.owner).toBe("reviewed");
});

test("review logic effects queue actions without applying them", async () => {
	const { runEffects } = await import("../lib/monitor-effects");
	const { listStagedActions } = await import("../lib/staged-actions");
	const monitorRid = `review-logic-${suffix}`;
	const runs = await runEffects({
		monitorRid, eventId: "event", monitorName: "Review logic", affected: [],
		metadata: { subscribers: [{ triggerEffects: { approval: { type: "logic", logic: {
			locator: { functionRid: "smoke", functionVersion: "0.0.0" }, logicInputs: {}, review: true,
			onSuccess: { actionTypeRid: "ri.actions.main.action-type.modify-flights", actionInputs: { origin: { type: "staticValue", staticValue: { type: "string", string: "DEN" } } } },
		} } } }] },
	}, { rows: async () => new Map(), previous: new Map(), userId: fallbackUser.id });
	expect(runs[0].status).toBe("SUCCEEDED");
	const pending = await listStagedActions(monitorRid);
	expect(pending).toHaveLength(1);
	expect(pending[0].parameters.origin).toBe("DEN");
	expect(pending[0].reviewData.type).toBe("openReview");
});

const addedLogic = (setRid: string) => ({
	type: "event",
	event: {
		eventType: {
			type: "objectSetEvent",
			objectSetEvent: { versionedObjectSetRid: setRid, eventType: "OBJECT_ADDED" },
		},
	},
});

const modifiedLogic = (setRid: string) => ({
	type: "event",
	event: {
		eventType: {
			type: "objectSetEvent",
			objectSetEvent: {
				versionedObjectSetRid: setRid,
				eventType: "OBJECT_MODIFIED",
				eventTypeV2: {
					type: "modified",
					modified: {
						propertiesModified: ["owner"],
						shouldMonitorObjectsAdded: false,
						shouldMonitorObjectsRemoved: false,
					},
				},
			},
		},
	},
});

const createMonitor = async (logic: unknown, metadata: Record<string, unknown>) => {
	const created = await call(
		sentinel,
		"POST",
		"/object-sentinel/api/registry/v0/monitors",
		{ name: "effects", logic, metadata, publishOnCreate: true },
	);
	const rid = created.data.locator.rid as string;
	for (let i = 0; i < 60; i++) {
		const stored = await kvGet<{ entries: [string, any][] }>("object-sentinel", "runtime");
		if (new Map(stored?.entries ?? []).get(rid)?.baseline) break;
		await Bun.sleep(50);
	}
	return rid;
};

const user = (userId: string) => ({ type: "user", user: { userId } });

const triggered = (rid: string) =>
	(monitorEvents.get(rid) ?? []).filter((e) => e.result.type === "triggered");

const drained = async (rid: string) => {
	for (let i = 0; i < 100 && !triggered(rid).length; i++) {
		await flushObjectEdits();
		await Bun.sleep(50);
	}
};

test("action effects edit each affected object without retriggering the monitor", async () => {
	const name = `act_${suffix}`;
	seedType(name);
	const setRid = await objectSetOf(name);
	const rid = await createMonitor(addedLogic(setRid), {
		subscribers: [
			{
				subscriberType: user(fallbackUser.id),
				triggerEffects: {
					assign: {
						type: "action",
						action: {
							actionTypeRid: `ri.actions.main.action-type.modify-${name}`,
							actionInputs: {
								objectRid: {
									type: "affectedObject",
									affectedObject: { objectTypeRid: `ri.ontology.main.object-type.${name}` },
								},
								owner: { type: "staticValue", staticValue: { type: "string", string: "bot" } },
							},
							executionMode: { type: "perObject", perObject: {} },
						},
					},
				},
			},
		],
	});
	await Bun.sleep(50);

	await apply("create", name, { id: "c", status: "open", owner: "cy" });
	await flushObjectEdits();
	await flushObjectEdits();

	const events = triggered(rid);
	expect(events).toHaveLength(1);
	expect(events[0].effects).toHaveLength(1);
	expect(events[0].effects[0].status).toBe("SUCCEEDED");
	expect((events[0].result as any).triggered.effectsResult.type).toBe("allEffectsSucceeded");
	const objectRid = `ri.phonograph2-objects.main.object.${name}.c`;
	const row = (await loadObjectRows([objectRid])).get(objectRid) as any;
	expect(row?.owner).toBe("bot");

	const logs = await call(
		sentinel,
		"PUT",
		`/object-sentinel/api/registry/v0/monitors/${rid}/events/${events[0].eventId}/effect-logs`,
		{},
	);
	expect(logs.data.logs).toHaveLength(1);
	expect(logs.data.logs[0].effectId).toBe("assign");
	expect(logs.data.logs[0].result.type).toBe("succeeded");
});

test("cyclic action effects are dropped unless cycles are allowed", async () => {
	const name = `cyc_${suffix}`;
	seedType(name);
	const setRid = await objectSetOf(name);
	const rid = await createMonitor(modifiedLogic(setRid), {
		subscribers: [
			{
				subscriberType: user(fallbackUser.id),
				triggerEffects: {
					bounce: {
						type: "action",
						action: {
							actionTypeRid: `ri.actions.main.action-type.modify-${name}`,
							actionInputs: {
								objectRid: { type: "affectedObject", affectedObject: {} },
								owner: { type: "staticValue", staticValue: { type: "string", string: "loop" } },
							},
						},
					},
				},
			},
		],
	});
	await Bun.sleep(50);
	await apply("modify", name, {
		objectRid: `ri.phonograph2-objects.main.object.${name}.a`,
		status: "open",
		owner: "zed",
	});
	for (let i = 0; i < 5; i++) await flushObjectEdits();
	expect(triggered(rid)).toHaveLength(1);
	const objectRid = `ri.phonograph2-objects.main.object.${name}.a`;
	const row = (await loadObjectRows([objectRid])).get(objectRid) as any;
	expect(row?.owner).toBe("loop");
});

test("notification effects reach subscribers and failed parents trigger their fallback", async () => {
	const name = `note_${suffix}`;
	seedType(name);
	const setRid = await objectSetOf(name);
	const recipient = "11111111-2222-4333-8444-555555555555";
	const rid = await createMonitor(addedLogic(setRid), {
		subscribers: [
			{
				subscriberType: user(recipient),
				triggerEffects: {
					notify: { type: "notification", notification: {} },
					broken: {
						type: "function",
						function: {
							functionLocator: { functionRid: "ri.function-registry.main.function.missing", functionVersion: "1.0.0" },
							functionInputs: {},
						},
					},
					fallback: {
						type: "function",
						function: {
							functionLocator: { functionRid: "smoke", functionVersion: "0.0.0" },
							functionInputs: {
								reason: { type: "failureMessage", failureMessage: {} },
								objects: { type: "affectedObjects", affectedObjects: {} },
								event: { type: "eventId", eventId: {} },
							},
							executionSettings: {
								triggerDependencyDefinition: {
									dependencyDefinitions: [
										{ effectId: "broken", dependency: { type: "triggerOnFailureThreshold", triggerOnFailureThreshold: {} } },
									],
								},
							},
						},
					},
				},
			},
		],
		renderingV2: {
			notify: {
				triggerEffectsRendering: {
					executionMode: { type: "perObject", perObject: {} },
					notificationEffectRendering: {
						type: "plainText",
						plainText: {
							shortContent: { heading: "New {{who}}", message: "Owner {{who}} joined", links: [] },
							inputs: {
								who: {
									type: "currentProperty",
									currentProperty: { objectType: `ri.ontology.main.object-type.${name}`, propertyRid: `ri.ontology.main.property.${name}.owner` },
								},
							},
						},
					},
				},
			},
		},
	});
	await Bun.sleep(50);
	await apply("create", name, { id: "n", status: "open", owner: "nat" });
	await flushObjectEdits();
	await drained(rid);

	const [event] = triggered(rid);
	const byId = Object.fromEntries(event.effects.map((run) => [run.effectId, run]));
	expect(byId.notify.status).toBe("SUCCEEDED");
	expect(byId.broken.status).toBe("FAILED");
	expect(byId.fallback.status).toBe("SUCCEEDED");
	const output = byId.fallback.executions[0].output as any;
	expect(output.event).toBe(event.eventId);
	expect(output.objects).toEqual([`ri.phonograph2-objects.main.object.${name}.n`]);
	expect(String(output.reason)).toContain("FunctionNotFound");
	expect((event.result as any).triggered.effectsResult.type).toBe("someEffectsFailed");

	const inbox = userContext.run({ ...fallbackUser, id: recipient }, () => listNotifications());
	const note = inbox.find((n) => n.notification.type === "object-sentinel:monitor-triggered-v3");
	expect(note).toBeDefined();
	expect((note as any).notification.arguments.monitor.rid).toBe(rid);
	expect((note as any).notification.arguments.monitorHistoryId).toBe(event.eventId);
	expect((note as any).notification.arguments.heading).toBe("New nat");
});

test("stream monitors trigger on new records and run effects per record", async () => {
	const datasetRid = `ri.foundry.main.dataset.stream_${suffix}`;
	const viewRid = `ri.foundry.main.view.stream_${suffix}`;
	registerStream({
		datasetRid,
		branch: "master",
		viewRid,
		createdBy: fallbackUser.id,
		createdAt: now,
		isActive: true,
		settings: {},
	});
	const rid = await createMonitor(
		{
			type: "streamCondition",
			streamCondition: {
				datasetRid,
				eventType: { type: "allNewRecords", allNewRecords: {} },
				streamResetSettings: { type: "throwOnReplay", throwOnReplay: {} },
			},
		},
		{
			subscribers: [
				{
					subscriberType: user(fallbackUser.id),
					triggerEffects: {
						echo: {
							type: "function",
							function: {
								functionLocator: { functionRid: "smoke", functionVersion: "0.0.0" },
								functionInputs: { temp: { type: "streamColumn", streamColumn: { columnName: "temp" } } },
							},
						},
					},
				},
			],
		},
	);
	const before = triggered(rid).length;
	appendRecords(viewRid, 0, [{ temp: 21 }, { temp: 42 }]);
	await flushMonitorStreams();
	const events = triggered(rid);
	expect(events.length).toBe(before + 1);
	const event = events.at(-1) as any;
	expect(event.result.triggered.numAffectedObjects).toBe(2);
	expect(event.effects[0].executions.map((e: any) => e.output.temp)).toEqual([21, 42]);
});

test("agent effects start a session for each affected object", async () => {
	const name = `agent_${suffix}`;
	seedType(name);
	const setRid = await objectSetOf(name);
	const rid = await createMonitor(addedLogic(setRid), {
		subscribers: [
			{
				subscriberType: user(fallbackUser.id),
				triggerEffects: {
					triage: {
						type: "agent",
						agent: {
							agentDefinitionLocator: { agentRid: "ri.aip-agents.main.agent.triage", version: "1.0" },
							sessionType: {
								type: "createSession",
								createSession: {
									inputs: { subject: { type: "affectedObject", affectedObject: {} } },
								},
							},
						},
					},
				},
			},
		],
	});
	await Bun.sleep(50);
	await apply("create", name, { id: "g", status: "open", owner: "gil" });
	await flushObjectEdits();
	await drained(rid);
	const [event] = triggered(rid);
	expect(event.effects[0].status).toBe("SUCCEEDED");
	const sessionId = (event.effects[0].executions[0].output as any).sessionId;
	const agents = (await import("../services/agent-engine")).default;
	const meta = await call(agents, "POST", "/agent-engine/api/sessions/metadata/by-id", { ids: [sessionId] });
	expect(meta.data.sessions[sessionId].sessionMetadata.callerRid).toBe(rid);
	expect(event.effects[0].executions[0].input.subject).toBe(
		`ri.phonograph2-objects.main.object.${name}.g`,
	);
});

test("monitor baselines and pending edits are persisted", async () => {
	const name = `persist_${suffix}`;
	seedType(name);
	const setRid = await objectSetOf(name);
	const rid = await createMonitor(
		{
			type: "scheduledEvent",
			scheduledEvent: {
				event: addedLogic(setRid).event,
				schedule: { cronExpression: "0 * * * *", timeZone: "UTC" },
				triggerIfNoAffectedObjects: false,
			},
		},
		{},
	);
	await Bun.sleep(50);
	await apply("create", name, { id: "p", status: "open", owner: "pat" });
	await flushObjectEdits();
	await Bun.sleep(50);
	const stored = await kvGet<{ entries: [string, any][] }>("object-sentinel", "runtime");
	const state = new Map(stored?.entries ?? []).get(rid);
	expect(state.baseline).toEqual([`ri.phonograph2-objects.main.object.${name}.a`]);
	expect(state.pending.map((edit: any) => edit.primaryKey)).toEqual(["p"]);
	expect(typeof state.lastScheduledRun).toBe("number");
});

test("monitor effects state is cleaned up", () => {
	monitors.clear();
	monitorEvents.clear();
});

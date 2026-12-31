import { expect, test } from "bun:test";
import { flushObjectEdits } from "../lib/object-changes";
import { files, resources, schemas, transactions } from "../lib/store";
import type { Ctx, Service } from "../router";
import actions from "../services/objects-writeback";
import objectSetService from "../services/object-set-service";
import sentinel, {
	monitorEvents,
	monitors,
	runScheduledMonitors,
} from "../services/object-sentinel";
import watcher, {
	objectSetWatcherSocketData,
} from "../services/object-set-watcher";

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
					objectSet: {
						type: "base",
						base: { objectTypeId: name },
					},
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

const createMonitor = async (logic: unknown, extra: Record<string, unknown> = {}) => {
	const created = await call(
		sentinel,
		"POST",
		"/object-sentinel/api/registry/v0/monitors",
		{ name: "watch", logic, metadata: {}, publishOnCreate: true, ...extra },
	);
	return created.data.locator.rid as string;
};

const eventLogic = (setRid: string, eventType: string, extra: unknown = {}) => ({
	type: "event",
	event: {
		eventType: {
			type: "objectSetEvent",
			objectSetEvent: {
				versionedObjectSetRid: setRid,
				eventType,
				...(extra as object),
			},
		},
	},
});

const triggered = (rid: string) =>
	(monitorEvents.get(rid) ?? []).filter((e) => e.result.type === "triggered");

test("object added monitors trigger when an action adds a matching object", async () => {
	const name = `adds_${suffix}`;
	seedType(name);
	const setRid = await objectSetOf(name);
	const rid = await createMonitor(eventLogic(setRid, "OBJECT_ADDED"));
	await Bun.sleep(50);

	await apply("create", name, { id: "c", status: "closed", owner: "cy" });
	await flushObjectEdits();
	expect(triggered(rid)).toHaveLength(0);

	await apply("create", name, { id: "d", status: "open", owner: "di" });
	await flushObjectEdits();
	const events = triggered(rid);
	expect(events).toHaveLength(1);
	const affected = events[0].affectedObjects as any[];
	expect(affected).toHaveLength(1);
	expect(affected[0].objectRid).toBe(
		`ri.phonograph2-objects.main.object.${name}.d`,
	);
	expect(affected[0].changeType).toBe("ADDED");
	expect((events[0].result as any).triggered.numAffectedObjects).toBe(1);

	const status = await call(
		sentinel,
		"GET",
		`/object-sentinel/api/registry/v0/monitors-getMonitorStatus/${rid}`,
	);
	expect(status.data.lastTriggeredEvent.eventId).toBe(events[0].eventId);
});

test("object removed and modified monitors report the objects they affect", async () => {
	const name = `changes_${suffix}`;
	seedType(name);
	const setRid = await objectSetOf(name);
	const removedRid = await createMonitor(eventLogic(setRid, "OBJECT_REMOVED"));
	const modifiedRid = await createMonitor(
		eventLogic(setRid, "OBJECT_MODIFIED", {
			eventTypeV2: {
				type: "modified",
				modified: {
					propertiesModified: ["owner"],
					shouldMonitorObjectsAdded: false,
					shouldMonitorObjectsRemoved: false,
				},
			},
		}),
	);
	await Bun.sleep(50);
	const objectRid = `ri.phonograph2-objects.main.object.${name}.a`;

	await apply("modify", name, { objectRid, status: "open", owner: "zed" });
	await flushObjectEdits();
	expect(triggered(modifiedRid)).toHaveLength(1);
	expect((triggered(modifiedRid)[0].affectedObjects as any[])[0].changeType).toBe(
		"MODIFIED",
	);
	expect(triggered(removedRid)).toHaveLength(0);

	await apply("modify", name, { objectRid, status: "closed" });
	await flushObjectEdits();
	expect(triggered(removedRid)).toHaveLength(1);
	expect((triggered(removedRid)[0].affectedObjects as any[])[0].objectRid).toBe(
		objectRid,
	);
	expect(triggered(modifiedRid)).toHaveLength(1);
});

test("manual execution of an all objects monitor lists every object", async () => {
	const name = `all_${suffix}`;
	seedType(name);
	const setRid = await objectSetOf(name);
	const rid = await createMonitor(eventLogic(setRid, "ALL_OBJECTS"));

	const executed = await call(
		sentinel,
		"POST",
		`/object-sentinel/api/executor/v0/monitors/${rid}/execute`,
		{ branchRid: "ri.branch.main" },
	);
	expect(executed.status).toBe(204);
	const events = triggered(rid);
	expect(events).toHaveLength(1);
	expect(events[0].triggerType).toBe("manual");
	expect(events[0].affectedObjects).toHaveLength(1);

	const next = await call(
		sentinel,
		"GET",
		`/object-sentinel/api/registry/v0/getNextExecutionAffectedObjects/${rid}`,
	);
	expect(next.data.affectedObjects).toHaveLength(1);

	const batch = await call(
		sentinel,
		"POST",
		"/object-sentinel/api/executor/v0/monitors/batchExecute",
		{
			monitorRid: rid,
			objectSetSource: { type: "objectSetRid", objectSetRid: setRid },
		},
	);
	expect(batch.status).toBe(200);
	const status = await call(
		sentinel,
		"POST",
		"/object-sentinel/api/executor/v0/monitors/batchExecuteStatus",
		{ eventId: batch.data.eventId },
	);
	expect(status.data.numTotal).toBe(1);
	expect(status.data.status).toBe("COMPLETED");
});

test("scheduled event monitors wait for their cron time", async () => {
	const name = `cron_${suffix}`;
	seedType(name);
	const setRid = await objectSetOf(name);
	const rid = await createMonitor({
		type: "scheduledEvent",
		scheduledEvent: {
			event: eventLogic(setRid, "OBJECT_ADDED").event,
			schedule: { cronExpression: "0 * * * *", timeZone: "UTC" },
			triggerIfNoAffectedObjects: false,
		},
	});
	await Bun.sleep(50);
	await apply("create", name, { id: "n", status: "open", owner: "nat" });
	await flushObjectEdits();
	expect(triggered(rid)).toHaveLength(0);

	await runScheduledMonitors(new Date(Date.now() + 2 * 3_600_000));
	expect(triggered(rid)).toHaveLength(1);
	expect(triggered(rid)[0].triggerType).toBe("scheduled");
});

test("the object set watcher pushes changes to subscribed sockets", async () => {
	const name = `watch_${suffix}`;
	seedType(name);
	const setRid = await objectSetOf(name);
	const sent: any[] = [];
	const socket = { send: (text: string) => sent.push(JSON.parse(text)) };
	const data = objectSetWatcherSocketData();
	data.message(socket as never, JSON.stringify({ id: "sub-1", requests: [{ objectSet: setRid }] }));
	expect(sent[0].type).toBe("subscribeResponses");
	const subscriptionId = sent[0].subscribeResponses.responses[0].success.id;
	await Bun.sleep(50);

	await apply("create", name, { id: "w", status: "closed", owner: "wy" });
	await flushObjectEdits();
	expect(sent).toHaveLength(1);

	await apply("create", name, { id: "x", status: "open", owner: "xi" });
	await flushObjectEdits();
	expect(sent).toHaveLength(2);
	expect(sent[1].type).toBe("objectSetChanged");
	expect(sent[1].objectSetChanged.id).toBe(subscriptionId);
	expect(sent[1].objectSetChanged.updates[0].state).toBe("ADDED_OR_UPDATED");
	expect(sent[1].objectSetChanged.updates[0].object.id).toBe("x");

	await apply("modify", name, {
		objectRid: `ri.phonograph2-objects.main.object.${name}.x`,
		status: "closed",
	});
	await flushObjectEdits();
	expect(sent[2].objectSetChanged.updates[0].state).toBe("REMOVED");

	data.close(socket as never);
	await apply("create", name, { id: "y", status: "open", owner: "yo" });
	await flushObjectEdits();
	expect(sent).toHaveLength(3);
	expect(await call(watcher, "POST", "/object-set-watcher/api/batchEnableWatcher", { requests: [] })).toBeDefined();
});

test("monitors state is cleaned up", () => {
	monitors.clear();
	monitorEvents.clear();
});

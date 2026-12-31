import { expect, test } from "bun:test";
import { files, resources, schemas, transactions } from "../lib/store";
import type { Ctx, Service } from "../router";
import objectSetService from "../services/object-set-service";
import sentinel, {
	type TsPointSource,
	monitorEvents,
	monitors,
	runScheduledMonitors,
	setTsPointSource,
} from "../services/object-sentinel";

type Point = { t: number; v: number | string };

const call = async (service: Service, method: string, path: string, payload: unknown = {}) => {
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
	return { status: response.status, data: text ? JSON.parse(text) : undefined };
};

const series = new Map<string, Point[]>();
const sorted = (seriesId: string) =>
	[...(series.get(seriesId) ?? [])].sort((a, b) => a.t - b.t);
const fake: TsPointSource = {
	async getPoints(seriesId, fromMs, toMs, limit) {
		const points = sorted(seriesId).filter((p) => p.t >= fromMs && p.t < toMs);
		return limit ? points.slice(0, limit) : points;
	},
	async firstPoint(seriesId) {
		return sorted(seriesId)[0];
	},
	async lastPoint(seriesId) {
		return sorted(seriesId).at(-1);
	},
};
const push = (seriesId: string, point: Point) => {
	series.set(seriesId, [...(series.get(seriesId) ?? []), point]);
};

const suffix = crypto.randomUUID().slice(0, 6);
const now = new Date().toISOString();

const seedObjects = (name: string, content: string) => {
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
	files.push({
		datasetRid: rid,
		transactionRid: `${rid}.txn1`,
		path: "data.csv",
		sizeBytes: content.length,
		content,
	});
};

const openSetOf = async (name: string) => {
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

const objectRid = (name: string, id: string) =>
	`ri.phonograph2-objects.main.object.${name}.${id}`;

const tsLogic = (objectSetRid: string, condition: unknown) => ({
	type: "timeSeries",
	timeSeries: { objectSetRid, condition, evaluationIntervalMs: 60_000 },
});

const createMonitor = async (logic: unknown) => {
	const created = await call(sentinel, "POST", "/object-sentinel/api/registry/v0/monitors", {
		name: "series watch",
		logic,
		metadata: {},
		publishOnCreate: true,
	});
	return created.data.locator.rid as string;
};

const eventsOf = (rid: string, triggerType?: string) =>
	(monitorEvents.get(rid) ?? []).filter(
		(event) => triggerType === undefined || event.triggerType === triggerType,
	);
const fired = (rid: string) =>
	(monitorEvents.get(rid) ?? []).filter((event) => event.result.type === "triggered");
const firedRids = (rid: string) =>
	fired(rid).flatMap((event) => (event.affectedObjects as { objectRid: string }[]).map((item) => item.objectRid));

const tick = (ms: number) => runScheduledMonitors(new Date(ms));

test("threshold monitors fire on crossing and clear when the series drops back", async () => {
	monitors.clear();
	monitorEvents.clear();
	setTsPointSource(fake);
	const base = Date.now() + 600_000;
	const name = `ts_thr_${suffix}`;
	seedObjects(name, "id,status,owner\na,open,ann\n");
	const setRid = await openSetOf(name);
	const rid = await createMonitor(
		tsLogic(setRid, { type: "threshold", operator: "ABOVE", value: 10 }),
	);
	const a = objectRid(name, "a");
	push(a, { t: base + 10_000, v: 5 });

	await tick(base + 60_000);
	expect(fired(rid)).toHaveLength(0);

	push(a, { t: base + 70_000, v: 12 });
	await tick(base + 120_000);
	expect(fired(rid)).toHaveLength(1);
	expect(fired(rid)[0].triggerType).toBe("scheduled");
	expect(firedRids(rid)).toEqual([a]);

	await tick(base + 180_000);
	expect(fired(rid)).toHaveLength(1);

	push(a, { t: base + 170_000, v: 3 });
	await tick(base + 240_000);
	expect(fired(rid)).toHaveLength(1);
	expect(eventsOf(rid, "recovered")).toHaveLength(1);
	expect((eventsOf(rid, "recovered")[0].affectedObjects as { objectRid: string }[])[0]?.objectRid).toBe(a);

	const status = await call(
		sentinel,
		"GET",
		`/object-sentinel/api/registry/v0/monitors-getMonitorStatus/${rid}`,
	);
	expect(status.data.lastRecoveredEvent.triggerType).toBe("recovered");
});

test("absence monitors fire after a silent duration and clear when data returns", async () => {
	monitors.clear();
	monitorEvents.clear();
	setTsPointSource(fake);
	const base = Date.now() + 600_000;
	const name = `ts_abs_${suffix}`;
	seedObjects(name, "id,status,owner\nc,open,cy\n");
	const setRid = await openSetOf(name);
	const rid = await createMonitor(tsLogic(setRid, { type: "absence", durationMs: 60_000 }));
	const c = objectRid(name, "c");
	push(c, { t: base, v: 1 });

	await tick(base + 60_000);
	expect(fired(rid)).toHaveLength(0);

	await tick(base + 120_000);
	expect(fired(rid)).toHaveLength(1);
	expect(firedRids(rid)).toEqual([c]);

	push(c, { t: base + 130_000, v: 1 });
	await tick(base + 180_000);
	expect(fired(rid)).toHaveLength(1);
	expect(eventsOf(rid, "recovered")).toHaveLength(1);
});

test("rate of change and rolling average conditions read their window", async () => {
	monitors.clear();
	monitorEvents.clear();
	setTsPointSource(fake);
	const base = Date.now() + 600_000;
	const name = `ts_win_${suffix}`;
	seedObjects(name, "id,status,owner\nr,open,ri\nq,open,qu\n");
	const setRid = await openSetOf(name);
	const rate = await createMonitor(
		tsLogic(setRid, {
			type: "rateOfChange",
			operator: "ABOVE",
			value: 0.5,
			windowMs: 60_000,
		}),
	);
	const average = await createMonitor(
		tsLogic(setRid, {
			type: "rollingAverage",
			operator: "BELOW",
			value: 4,
			windowMs: 60_000,
		}),
	);
	const r = objectRid(name, "r");
	const q = objectRid(name, "q");
	push(r, { t: base, v: 0 });
	push(r, { t: base + 30_000, v: 30 });
	push(q, { t: base + 10_000, v: 1 });
	push(q, { t: base + 20_000, v: 5 });

	await tick(base + 60_000);
	expect(firedRids(rate)).toEqual([r]);
	expect(firedRids(average)).toEqual([q]);
});

test("searching monitors does not record plain events for time series monitors", async () => {
	monitors.clear();
	monitorEvents.clear();
	setTsPointSource(fake);
	const name = `ts_search_${suffix}`;
	seedObjects(name, "id,status,owner\ns,open,sa\n");
	const setRid = await openSetOf(name);
	const rid = await createMonitor(
		tsLogic(setRid, { type: "threshold", operator: "BELOW", value: 0 }),
	);
	const before = eventsOf(rid).length;
	await call(sentinel, "PUT", "/object-sentinel/api/registry/v0/monitors-search", {});
	expect(eventsOf(rid)).toHaveLength(before);
});

test("time series test state is cleaned up", () => {
	setTsPointSource(undefined);
	monitors.clear();
	monitorEvents.clear();
});

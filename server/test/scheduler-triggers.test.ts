import { beforeAll, expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { notifyTransactionCommit } from "../lib/store";
import scheduler, {
	dispatch,
	lintableSchedules,
	tickSchedules,
} from "../services/scheduler";

registerExtraSeed();

const call = async (path: string, body?: unknown) => {
	const url = new URL(`http://localhost/scheduler/api/scheduler${path}`);
	const method = body === undefined ? "GET" : "POST";
	const response = await scheduler.handle({
		path: url.pathname,
		url,
		req: new Request(url, { method }),
		method,
		body: async () => body,
	});
	if (!response) throw new Error(`Unhandled route ${path}`);
	return response;
};

const products = "ri.foundry.main.dataset.products";
const orders = "ri.foundry.main.dataset.orders";
const missing = "ri.foundry.main.dataset.does-not-exist";

const action = (datasetRid: string) => ({
	type: "runBuild",
	runBuild: {
		branch: "master",
		jobSpecSelections: [{ type: "single", single: { datasetRid } }],
	},
});

const cron = (cronExpression: string, timeZone = "UTC") => ({
	type: "time",
	time: { time: { cronExpression, timeZone } },
});

const committed = (datasetRid: string) => ({
	type: "event",
	event: {
		event: {
			type: "transactionCommitted",
			transactionCommitted: { datasetRid, branch: "master" },
		},
	},
});

const succeeded = (datasetRid: string) => ({
	type: "event",
	event: {
		event: {
			type: "jobSucceeded",
			jobSucceeded: { datasetRid, branch: "master" },
		},
	},
});

const create = async (body: Record<string, unknown>) => {
	const response = await call("/create-schedules", [body]);
	expect(response.status).toBe(200);
	const map = (await response.json()) as Record<string, { rid: string }>;
	return Object.values(map)[0];
};

type Run = {
	result: { type: string };
	reason: {
		type: string;
		conditionallyTriggered?: {
			fulfilledConditionsV2: { __typename: string }[];
		};
	};
};

const runsOf = async (rid: string) =>
	((await (await call(`/runs/${rid}`)).json()) as { runs: Run[] }).runs;

const day = 24 * 3600 * 1000;

beforeAll(async () => {
	await call(
		"/disable-schedules",
		lintableSchedules().map((schedule) => schedule.rid),
	);
});

const commit = {
	type: "transactionCommitted",
	transactionCommitted: { datasetRid: products, branch: "master" },
};

test("a cron schedule fires once its time has passed on a fake clock", async () => {
	const schedule = await create({
		name: "cron fire",
		trigger: cron("0 0 6 * * ?"),
		action: action(orders),
	});
	await tickSchedules(new Date(Date.now() - 1000));
	expect(await runsOf(schedule.rid)).toHaveLength(0);
	await tickSchedules(new Date(Date.now() + 2 * day));
	const runs = await runsOf(schedule.rid);
	expect(runs).toHaveLength(1);
	expect(runs[0].reason.type).toBe("conditionallyTriggered");
	expect(
		runs[0].reason.conditionallyTriggered?.fulfilledConditionsV2[0].__typename,
	).toBe("TimeTrigger");
	await tickSchedules(new Date(Date.now() + 2 * day + 1000));
	expect(await runsOf(schedule.rid)).toHaveLength(1);
	await call("/delete-schedules", [schedule.rid]);
});

test("time triggers honor their time zone", async () => {
	const schedule = await create({
		name: "zoned",
		trigger: cron("0 0 0 * * ?", "Asia/Tokyo"),
		action: action(orders),
	});
	const base = Date.now();
	await tickSchedules(new Date(base));
	await tickSchedules(new Date(base + day + 1000));
	expect(await runsOf(schedule.rid)).toHaveLength(1);
	await call("/delete-schedules", [schedule.rid]);
});

test("a dataset updated schedule fires when a transaction commits on the watched dataset", async () => {
	const schedule = await create({
		name: "on commit",
		trigger: committed(products),
		action: action(orders),
	});
	notifyTransactionCommit(orders);
	await Bun.sleep(300);
	expect(await runsOf(schedule.rid)).toHaveLength(0);
	notifyTransactionCommit(products);
	await Bun.sleep(1000);
	expect(await runsOf(schedule.rid)).toHaveLength(1);
	await call("/delete-schedules", [schedule.rid]);
});

test("job succeeded and run succeeded schedules fire when another schedule's build finishes", async () => {
	const upstream = await create({
		name: "upstream",
		trigger: cron("0 0 5 * * ?"),
		action: action(products),
	});
	const downstream = await create({
		name: "downstream",
		trigger: succeeded(products),
		action: action(orders),
	});
	const chained = await create({
		name: "chained",
		trigger: {
			type: "event",
			event: {
				event: {
					type: "scheduledRunSucceeded",
					scheduledRunSucceeded: { scheduleRid: upstream.rid },
				},
			},
		},
		action: action(orders),
	});
	await tickSchedules(new Date(Date.now() - 1000));
	await tickSchedules(new Date(Date.now() + 2 * day));
	await Bun.sleep(500);
	expect(await runsOf(upstream.rid)).toHaveLength(1);
	expect(await runsOf(downstream.rid)).toHaveLength(1);
	expect(await runsOf(chained.rid)).toHaveLength(1);
	await call("/delete-schedules", [upstream.rid, downstream.rid, chained.rid]);
});

test("and triggers fire only after both parts happened and reset after the run", async () => {
	const schedule = await create({
		name: "and",
		trigger: {
			type: "and",
			and: { triggers: [cron("0 0 7 * * ?"), committed(products)] },
		},
		action: action(orders),
	});
	await tickSchedules(new Date(Date.now() - 1000));
	await tickSchedules(new Date(Date.now() + 2 * day));
	expect(await runsOf(schedule.rid)).toHaveLength(0);
	notifyTransactionCommit(products);
	await Bun.sleep(800);
	const runs = await runsOf(schedule.rid);
	expect(runs).toHaveLength(1);
	expect(
		runs[0].reason.conditionallyTriggered?.fulfilledConditionsV2,
	).toHaveLength(2);
	notifyTransactionCommit(products);
	await Bun.sleep(500);
	expect(await runsOf(schedule.rid)).toHaveLength(1);
	await tickSchedules(new Date(Date.now() + 4 * day));
	await Bun.sleep(500);
	expect(await runsOf(schedule.rid)).toHaveLength(2);
	await call("/delete-schedules", [schedule.rid]);
});

test("or triggers fire on any part", async () => {
	const schedule = await create({
		name: "or",
		trigger: {
			type: "or",
			or: { triggers: [cron("0 0 8 * * ?"), committed(products)] },
		},
		action: action(orders),
	});
	notifyTransactionCommit(products);
	await Bun.sleep(800);
	expect(await runsOf(schedule.rid)).toHaveLength(1);
	await call("/delete-schedules", [schedule.rid]);
});

test("paused and expired schedules never fire", async () => {
	const paused = await create({
		name: "paused",
		trigger: committed(products),
		action: action(orders),
	});
	const expired = await create({
		name: "expired",
		trigger: committed(products),
		action: action(orders),
	});
	await call("/disable-schedules", [paused.rid]);
	await call("/update-schedule-expiration", {
		scheduleRids: [expired.rid],
		expired: true,
	});
	await dispatch(commit);
	expect(await runsOf(paused.rid)).toHaveLength(0);
	expect(await runsOf(expired.rid)).toHaveLength(0);
	await call("/delete-schedules", [paused.rid, expired.rid]);
});

test("a schedule that requires a successful previous run skips after a failed run", async () => {
	const schedule = await create({
		name: "failed previous",
		trigger: committed(products),
		action: action(missing),
		triggerAfterSuccessfulRun: true,
	});
	await dispatch(commit);
	const first = await runsOf(schedule.rid);
	expect(first).toHaveLength(1);
	expect(first[0].result.type).toBe("failed");
	await dispatch(commit);
	expect(await runsOf(schedule.rid)).toHaveLength(1);
	await call("/delete-schedules", [schedule.rid]);
});

test("a project scoped schedule outside its projects does not fire", async () => {
	const schedule = await create({
		name: "scoped",
		trigger: committed(products),
		action: action(orders),
		tokenMode: "PROJECT_SCOPED",
		projectRids: ["ri.compass.main.folder.nowhere"],
	});
	await dispatch(commit);
	expect(await runsOf(schedule.rid)).toHaveLength(0);
	await call("/delete-schedules", [schedule.rid]);
});

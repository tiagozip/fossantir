import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import scheduler from "../services/scheduler";

registerExtraSeed();

const call = async (path: string, body?: unknown, method?: string) => {
	const url = new URL(`http://localhost/scheduler/api/scheduler${path}`);
	const verb = method ?? (body === undefined ? "GET" : "POST");
	const response = await scheduler.handle({
		path: url.pathname,
		url,
		req: new Request(url, { method: verb }),
		method: verb,
		body: async () => body,
	});
	if (!response) throw new Error(`Unhandled route ${path}`);
	return response;
};

const products = "ri.foundry.main.dataset.products";
const orders = "ri.foundry.main.dataset.orders";

const action = (selection: Record<string, unknown>) => ({
	type: "runBuild",
	runBuild: { branch: "master", jobSpecSelections: [selection] },
});

const single = (datasetRid: string) => ({
	type: "single",
	single: { datasetRid },
});

const timeTrigger = (cronExpression: string) => ({
	type: "time",
	time: { time: { cronExpression, timeZone: "UTC" } },
});

const create = async (body: Record<string, unknown>) => {
	const response = await call("/create-schedules", [body]);
	expect(response.status).toBe(200);
	const map = (await response.json()) as Record<
		string,
		{ rid: string; versionRid: string }
	>;
	return Object.values(map)[0];
};

test("validate-cron-expression reports errors and accepts valid input", async () => {
	expect(
		await (await call("/validate-cron-expression", "0 0 * * * ?")).json(),
	).toEqual({ error: null });
	const bad = (await (
		await call("/validate-cron-expression", "nope")
	).json()) as { error: string };
	expect(bad.error).toBeString();
});

test("create, update and read back a schedule version", async () => {
	const created = await create({
		name: "write test",
		description: "first",
		trigger: timeTrigger("0 0 12 * * ?"),
		action: action(single(orders)),
		tokenMode: "USER_TOKEN",
		projectRids: [],
	});
	expect(created.rid).toStartWith("ri.scheduler.main.schedule.");
	const fetched = (await (await call(`/schedules/${created.rid}`)).json()) as {
		name: string;
	};
	expect(fetched.name).toBe("write test");

	const stale = await call("/update-schedules", {
		[created.rid]: {
			expectedVersionRidToReplace: "ri.scheduler.main.schedule-version.nope",
			trigger: timeTrigger("0 0 13 * * ?"),
			action: action(single(orders)),
		},
	});
	expect(stale.status).toBe(409);
	expect(((await stale.json()) as { errorName: string }).errorName).toBe(
		"Scheduler:ScheduleVersionIdHasChanged",
	);

	const updated = (await (
		await call("/update-schedules", {
			[created.rid]: {
				expectedVersionRidToReplace: created.versionRid,
				trigger: timeTrigger("0 0 13 * * ?"),
				action: action({
					type: "upstream",
					upstream: { datasetRids: [products], datasetRidsToIgnore: [] },
				}),
			},
		})
	).json()) as Record<string, { versionRid: string }>;
	const next = updated[created.rid];
	expect(next.versionRid).not.toBe(created.versionRid);

	const versions = (await (
		await call("/get-schedule-versions", [created.versionRid, next.versionRid])
	).json()) as Record<string, { scheduleRid: string }>;
	expect(Object.keys(versions).sort()).toEqual(
		[created.versionRid, next.versionRid].sort(),
	);
	expect(versions[created.versionRid].scheduleRid).toBe(created.rid);

	await call("/update-schedule-metadatas", {
		[created.rid]: { name: "renamed", description: "second" },
	});
	const renamed = (await (await call(`/schedules/${created.rid}`)).json()) as {
		name: string;
		description: string;
	};
	expect(renamed).toMatchObject({ name: "renamed", description: "second" });

	const preview = (await (
		await call("/resolve-schedule-preview", {
			action: action({
				type: "connecting",
				connecting: {
					upstreamDatasetRids: [orders],
					downstreamDatasetRids: [products],
					datasetRidsToIgnore: [],
				},
			}),
		})
	).json()) as { affectedDatasetRids: string[]; inputDatasetRids: string[] };
	expect(preview.affectedDatasetRids).toEqual([products]);
	expect(preview.inputDatasetRids).toEqual([orders]);

	await call("/delete-schedules", [created.rid]);
	expect((await call(`/schedules/${created.rid}`)).status).toBe(404);
});

test("create rejects invalid triggers and actions", async () => {
	const badCron = await call("/create-schedules", [
		{
			name: "bad",
			trigger: timeTrigger("not a cron"),
			action: action(single(orders)),
		},
	]);
	expect(badCron.status).toBe(400);
	const noBuild = await call("/create-schedules", [
		{
			name: "bad",
			trigger: timeTrigger("0 0 12 * * ?"),
			action: {
				type: "runBuild",
				runBuild: { branch: "master", jobSpecSelections: [] },
			},
		},
	]);
	expect(noBuild.status).toBe(400);
});

test("next run times cover enabled time schedules only", async () => {
	const created = await create({
		name: "next",
		trigger: timeTrigger("0 0 12 * * ?"),
		action: action(single(orders)),
	});
	const times = (await (
		await call("/get-next-run-times", [created.rid, "ri.unknown"])
	).json()) as Record<string, string>;
	expect(Object.keys(times)).toEqual([created.rid]);
	expect(new Date(times[created.rid]).getTime()).toBeGreaterThan(Date.now());
	await call("/disable-schedules", [created.rid]);
	expect(
		await (await call("/get-next-run-times", [created.rid])).json(),
	).toEqual({});
	await call("/delete-schedules", [created.rid]);
});

test("dataset and event lookups find schedules by selection", async () => {
	const created = await create({
		name: "lookups",
		trigger: {
			type: "event",
			event: {
				event: {
					type: "transactionCommitted",
					transactionCommitted: { datasetRid: orders, branch: "master" },
				},
			},
		},
		action: action({
			type: "upstream",
			upstream: { datasetRids: [products], datasetRidsToIgnore: [] },
		}),
	});
	const byAffected = (await (
		await call("/get-schedules-by-affected-dataset3", {
			datasetRids: [products],
			branches: ["master"],
		})
	).json()) as { schedule: { rid: string }; affectedDatasets: string[] }[];
	expect(byAffected.map((entry) => entry.schedule.rid)).toContain(created.rid);
	const byBuild = (await (
		await call("/get-schedules-by-run-build-dataset", {
			datasetRids: [products],
			branch: "master",
		})
	).json()) as { rid: string }[];
	expect(byBuild.map((entry) => entry.rid)).toContain(created.rid);
	const byEvent = (await (
		await call("/get-schedules-by-event", {
			events: [
				{
					type: "transactionCommitted",
					transactionCommitted: { datasetRid: orders, branch: "master" },
				},
			],
		})
	).json()) as { rid: string }[];
	expect(byEvent.map((entry) => entry.rid)).toEqual([created.rid]);
	await call("/delete-schedules", [created.rid]);
});

test("recent runs and paged runs report run results", async () => {
	const rid = "ri.scheduler.main.schedule.demo-products";
	await call(`/schedules/${rid}/run`, {});
	const bulk = (await (
		await call("/recent-runs-bulk", {
			scheduleRids: [rid],
			maxRunsPerSchedule: 1,
		})
	).json()) as Record<
		string,
		{ scheduleVersionRid: string; result: { type: string } }[]
	>;
	expect(bulk[rid]).toHaveLength(1);
	expect(bulk[rid][0].result.type).toBe("succeeded");
	expect(bulk[rid][0].scheduleVersionRid).toStartWith("ri.scheduler.main");
	const page = (await (await call(`/runs/${rid}?pageSize=1`)).json()) as {
		runs: unknown[];
		nextPageToken: string | null;
	};
	expect(page.runs).toHaveLength(1);
	expect(page.nextPageToken).toBe("1");
});

test("resolve-schedule returns the preview for a stored schedule", async () => {
	const response = await call(
		"/resolve-schedule/ri.scheduler.main.schedule.demo-products",
	);
	expect(await response.json()).toEqual({
		affectedDatasetRids: [products],
		inputDatasetRids: [],
	});
	expect((await call("/resolve-schedule/ri.unknown")).status).toBe(404);
});

test("the trigger loop fires due time schedules and commit-event schedules", async () => {
	const { tickSchedules } = await import("../services/scheduler");
	const { notifyTransactionCommit } = await import("../lib/store");
	const runsOf = async (rid: string) =>
		((await (await call(`/runs/${rid}`)).json()) as { runs: unknown[] }).runs
			.length;
	const timed = await create({
		name: "tick",
		trigger: timeTrigger("0 0 12 * * ?"),
		action: action(single(orders)),
	});
	await tickSchedules(new Date(Date.now() + 2 * 24 * 3600 * 1000));
	expect(await runsOf(timed.rid)).toBe(1);

	const evented = await create({
		name: "on commit",
		trigger: {
			type: "event",
			event: {
				event: {
					type: "transactionCommitted",
					transactionCommitted: { datasetRid: products, branch: "master" },
				},
			},
		},
		action: action(single(orders)),
	});
	notifyTransactionCommit(products);
	await Bun.sleep(1500);
	expect(await runsOf(evented.rid)).toBe(1);
	await call("/delete-schedules", [timed.rid, evented.rid]);
});

test("and triggers fire only once every child condition is satisfied", async () => {
	const { tickSchedules } = await import("../services/scheduler");
	const { notifyTransactionCommit } = await import("../lib/store");
	const runsOf = async (rid: string) =>
		((await (await call(`/runs/${rid}`)).json()) as { runs: unknown[] }).runs
			.length;
	const anded = await create({
		name: "and trigger",
		trigger: {
			type: "and",
			and: {
				triggers: [
					timeTrigger("0 0 12 * * ?"),
					{
						type: "event",
						event: {
							event: {
								type: "transactionCommitted",
								transactionCommitted: { datasetRid: products, branch: "master" },
							},
						},
					},
				],
			},
		},
		action: action(single(orders)),
	});

	notifyTransactionCommit(products);
	await Bun.sleep(200);
	expect(await runsOf(anded.rid)).toBe(0);

	await tickSchedules(new Date(Date.now() + 20 * 24 * 3600 * 1000));
	expect(await runsOf(anded.rid)).toBe(1);

	notifyTransactionCommit(products);
	await Bun.sleep(200);
	expect(await runsOf(anded.rid)).toBe(1);

	await tickSchedules(new Date(Date.now() + 40 * 24 * 3600 * 1000));
	expect(await runsOf(anded.rid)).toBe(2);

	await call("/delete-schedules", [anded.rid]);
});

test("update-schedule-expiration, acquireOwnership and run-with-overrides update schedule state and record runs", async () => {
	const created = await create({
		name: "overrides-and-ownership",
		trigger: timeTrigger("0 0 8 * * ?"),
		action: action(single(products)),
	});
	const expRes = await call("/update-schedule-expiration", {
		scheduleRids: [created.rid],
		expired: true,
	});
	expect(expRes.status).toBe(200);
	const afterExp = (await (
		await call(`/schedules/${created.rid}`)
	).json()) as {
		expired: boolean;
		expirationAttribution: { userId: string; time: string };
	};
	expect(afterExp.expired).toBe(true);
	expect(afterExp.expirationAttribution.userId).not.toBe("");

	const ownRes = await call("/acquireOwnership", {
		scheduleRids: [created.rid],
		userId: "00000000-0000-0000-0000-000000000099",
	});
	expect(ownRes.status).toBe(200);
	const afterOwn = (await (
		await call(`/schedules/${created.rid}`)
	).json()) as {
		attribution: { userId: string };
	};
	expect(afterOwn.attribution.userId).toBe(
		"00000000-0000-0000-0000-000000000099",
	);

	const runRes = await call(`/schedules/${created.rid}/run-with-overrides`, {
		branch: "master",
		forceBuild: true,
	});
	expect(runRes.status).toBe(200);
	const runBody = (await runRes.json()) as {
		scheduleRid: string;
		result: { succeeded: { resultRid: string } };
	};
	expect(runBody.scheduleRid).toBe(created.rid);
	expect(runBody.result.succeeded.resultRid).toStartWith(
		"ri.foundry.main.build.",
	);

	expect(
		(
			await call("/update-schedule-expiration", {
				scheduleRids: ["ri.scheduler.main.schedule.unknown"],
				expired: true,
			})
		).status,
	).toBe(404);
	expect(
		(
			await call("/acquireOwnership", {
				scheduleRids: ["ri.scheduler.main.schedule.unknown"],
			})
		).status,
	).toBe(404);
	await call("/delete-schedules", [created.rid]);
});

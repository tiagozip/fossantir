import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import { me, resources } from "../lib/store";
import scheduler from "../services/scheduler";

registerExtraSeed();

const products = "ri.foundry.main.dataset.products";
const orders = "ri.foundry.main.dataset.orders";
const projectRid = resources.find(
	(resource) => resource.type === "compass-project",
)?.rid as string;
const trigger = {
	type: "time",
	time: { time: { cronExpression: "0 0 12 * * ?", timeZone: "UTC" } },
};
const event = {
	type: "transactionCommitted",
	transactionCommitted: { datasetRid: orders, branch: "master" },
};
const action = {
	type: "runBuild",
	runBuild: {
		branch: "master",
		jobSpecSelections: [
			{
				type: "connecting",
				connecting: {
					upstreamDatasetRids: [orders],
					downstreamDatasetRids: [products],
					datasetRidsToIgnore: [],
				},
			},
		],
	},
};

type Schedule = {
	rid: string;
	versionRid: string;
	name: string;
	description: string;
	expired: boolean;
	attribution: { userId: string };
	trigger: typeof trigger;
};
type Run = {
	rid: string;
	scheduleRid: string;
	scheduleVersionRid: string;
	reason: { userTriggered: { userId: string } };
	result: { type: string; succeeded: { resultRid: string } };
};
type State = {
	saved: Record<string, Schedule>;
	versions: Record<string, Schedule>;
};

const call = async (
	path: string,
	body?: unknown,
	method = body === undefined ? "GET" : "POST",
	headers?: HeadersInit,
) => {
	const url = new URL(`http://localhost/scheduler/api${path}`);
	const response = await scheduler.handle({
		path: url.pathname,
		url,
		req: new Request(url, { method, headers }),
		method,
		body: async () => body,
	});
	if (!response) throw new Error(`Unhandled ${method} ${url.pathname}`);
	return response;
};

const jsonCall = async <T>(path: string, body?: unknown, headers?: HeadersInit) => {
	const response = await call(path, body, undefined, headers);
	expect(response.status).toBe(200);
	return (await response.json()) as T;
};

const persisted = async () => {
	const state = await kvGet<State>("scheduler", "schedule-state");
	expect(state).not.toBeNull();
	return state as State;
};

test("all listed scheduler operations read, compute and persist real schedule state", async () => {
	const name = `operations ${crypto.randomUUID()}`;
	const request = {
		name,
		description: "contract coverage",
		trigger,
		action,
		projectRids: [projectRid],
		tokenMode: "USER_TOKEN",
	};
	const created = await jsonCall<Record<string, Schedule>>(
		"/scheduler/create-schedules",
		[request],
	);
	const schedule = Object.values(created)[0];
	const rid = schedule.rid;
	expect((await persisted()).saved[rid].name).toBe(name);
	try {
		const fetched = await jsonCall<Record<string, Schedule>>("/scheduler/get-schedules", [rid, "ri.scheduler.main.schedule.missing"]);
		expect(Object.keys(fetched)).toEqual([rid]);
		expect(fetched[rid].name).toBe(name);
		expect(await jsonCall("/scheduler/get-schedules", ["ri.scheduler.main.schedule.missing"])).toEqual({});
		for (const path of [
			"/scheduler/search-schedules",
			"/scheduler/search-schedules-2",
		]) {
			const page = await jsonCall<{ values: Schedule[]; totalNumberOfResultsV2: number }>(
				path,
				{ postFilter: { nameOrRid: rid }, pageSize: 1 },
			);
			expect(page.values.map((value) => value.rid)).toEqual([rid]);
			expect(page.totalNumberOfResultsV2).toBe(1);
			const empty = await jsonCall<{ values: Schedule[] }>(path, {
				postFilter: { nameOrRid: `${name}-absent` },
			});
			expect(empty.values).toEqual([]);
		}

		await jsonCall("/scheduler/acquireOwnership", {
			scheduleRids: [rid], userId: "scheduler-contract-owner",
		});
		expect((await persisted()).saved[rid].attribution.userId).toBe("scheduler-contract-owner");
		const ownerTrigger = { type: "time", time: { time: { cronExpression: "0 30 12 * * ?", timeZone: "UTC" } } };
		const ownerUpdate = { [rid]: { ...request, trigger: ownerTrigger, expectedVersionRidToReplace: schedule.versionRid } };
		const updated = await jsonCall<Record<string, Schedule>>(
			"/scheduler/update-schedules-on-behalf-of-owner", ownerUpdate,
		);
		const ownerVersion = updated[rid].versionRid;
		expect(ownerVersion).not.toBe(schedule.versionRid);
		expect(updated[rid].attribution.userId).toBe("scheduler-contract-owner");
		expect((await persisted()).saved[rid]).toMatchObject({ versionRid: ownerVersion, trigger: ownerTrigger });
		expect((await call("/scheduler/update-schedules-on-behalf-of-owner", ownerUpdate)).status).toBe(409);
		const replaced = await jsonCall<Record<string, Schedule>>(
			"/scheduler/update-schedules",
			{ [rid]: { ...request, expectedVersionRidToReplace: ownerVersion } },
		);
		const versionRid = replaced[rid].versionRid;
		expect(versionRid).not.toBe(ownerVersion);
		expect((await persisted()).versions[ownerVersion].attribution.userId).toBe("scheduler-contract-owner");
		const versions = await jsonCall<Record<string, Schedule>>(
			"/scheduler/get-schedule-versions", [schedule.versionRid, ownerVersion, versionRid],
		);
		expect(Object.keys(versions).sort()).toEqual([schedule.versionRid, ownerVersion, versionRid].sort());
		expect(versions[schedule.versionRid].rid).toBe(rid);
		expect((await jsonCall<Schedule>(`/scheduler/versions/${ownerVersion}`)).attribution.userId).toBe("scheduler-contract-owner");

		await jsonCall("/scheduler/update-schedule-metadatas", { [rid]: { name: `${name} renamed`, description: "updated metadata" } });
		expect((await persisted()).saved[rid]).toMatchObject({ name: `${name} renamed`, description: "updated metadata" });
		await jsonCall("/scheduler/update-schedule-expiration", { scheduleRids: [rid], expired: true });
		expect((await persisted()).saved[rid].expired).toBe(true);
		expect(await jsonCall("/scheduler/get-next-run-times", [rid])).toEqual({});
		await jsonCall("/scheduler/update-schedule-expiration", { scheduleRids: [rid], expired: false });
		const times = await jsonCall<Record<string, string>>("/scheduler/get-next-run-times", [rid, "ri.unknown"]);
		expect(Object.keys(times)).toEqual([rid]);
		expect(new Date(times[rid]).getTime()).toBeGreaterThan(Date.now());
		expect(new Date(await jsonCall<string>(`/scheduler/schedules/${rid}/next`)).getTime()).toBeGreaterThan(Date.now());
		expect((await jsonCall<{ enabled: boolean }>(`/scheduler/schedules/${rid}/state`)).enabled).toBe(true);
		const states = await jsonCall<Record<string, { enabled: boolean }>>("/scheduler/get-schedule-states", [rid, "ri.unknown"]);
		expect(states).toMatchObject({ [rid]: { enabled: true } });
		expect(Object.keys(states)).toEqual([rid]);

		const bulk = await jsonCall<Record<string, Schedule[]>>("/scheduler/get-bulk-schedules-by-run-build-dataset", { datasetRids: [products, "ri.unknown"], branch: "master" });
		expect(bulk[products].map((value) => value.rid)).toContain(rid);
		expect(bulk["ri.unknown"]).toEqual([]);
		for (const path of [
			"/scheduler/get-schedules-by-affected-dataset2",
			"/scheduler/get-schedules-by-affected-dataset3",
		]) {
			const matches = await jsonCall<{ schedule: Schedule; affectedDatasets: string[] }[]>(path, { datasetRids: [products], branches: ["master"] });
			expect(matches.find((value) => value.schedule.rid === rid)?.affectedDatasets).toContain(products);
			const otherBranch = await jsonCall<{ schedule: Schedule }[]>(path, { datasetRids: [products], branches: ["missing-branch"] });
			expect(otherBranch.map((value) => value.schedule.rid)).not.toContain(rid);
		}
		const affected = await jsonCall<Schedule[]>("/scheduler/get-schedules-by-affected-dataset", { datasetRids: [products], branches: ["master"] });
		expect(affected.map((value) => value.rid)).toContain(rid);
		const unresolvable = await call("/scheduler/resolve-schedule-preview", { action: { type: "runBuild", runBuild: { branch: "master", jobSpecSelections: [] } } });
		expect(unresolvable.status).toBe(400);
		expect((await unresolvable.json()).errorName).toBe("Scheduler:InvalidResolvedAction");
		for (const path of ["/scheduler/get-schedules-by-input-dataset", "/scheduler/get-schedules-by-input-dataset2"]) {
			const matches = await jsonCall<{ schedule: Schedule; inputDatasets: string[] }[]>(path, { datasetRids: [orders] });
			expect(matches.find((value) => value.schedule.rid === rid)?.inputDatasets).toEqual([orders]);
		}
		const byProject = await jsonCall<{ data: Schedule[] }>("/scheduler/get-schedules-by-project", { projectRid });
		expect(byProject.data.map((value) => value.rid)).toContain(rid);
		const byBuild = await jsonCall<Schedule[]>("/scheduler/get-schedules-by-run-build-dataset", { datasetRids: [products], branch: "master" });
		expect(byBuild.map((value) => value.rid)).toContain(rid);
		const byBuild2 = await jsonCall<{ schedule: Schedule; buildDatasets: string[] }[]>("/scheduler/get-schedules-by-run-build-dataset2", { datasetRids: [products], branch: "master" });
		expect(byBuild2.find((value) => value.schedule.rid === rid)?.buildDatasets).toEqual([products]);
		const byUser = await jsonCall<Schedule[]>("/scheduler/get-schedules-by-user", { userId: me.id });
		expect(byUser.map((value) => value.rid)).toContain(rid);

		const expectedPreview = { affectedDatasetRids: [products], inputDatasetRids: [orders] };
		expect(await jsonCall("/scheduler/resolve-schedule-preview", { action })).toEqual(expectedPreview);
		expect(await jsonCall("/scheduler/resolve-schedule-preview", { action: { type: "runBuild", runBuild: { branch: "master", jobSpecSelections: [{ type: "single", single: { datasetRid: orders } }] } } })).toEqual({ affectedDatasetRids: [orders], inputDatasetRids: [] });
		expect(await jsonCall(`/scheduler/resolve-schedule/${rid}`)).toEqual(expectedPreview);
		for (const path of [`/scheduler/schedules/${rid}/can-delete-schedule`, `/scheduler/schedules/${rid}/can-edit-schedule`]) {
			expect(await jsonCall<boolean>(path)).toBe(true);
			await userContext.run({ ...fallbackUser, id: "unrelated-user", isAdmin: false }, async () => {
				expect(await jsonCall<boolean>(path)).toBe(false);
			});
		}
		expect(await jsonCall<boolean>("/scheduler/schedules/can-create-schedule", request)).toBe(true);
		expect(await jsonCall<boolean>("/scheduler/schedules/can-create-schedule", { trigger: { type: "never" }, action: { type: "runBuild", runBuild: { jobSpecSelections: [] } } })).toBe(false);
		expect(await jsonCall("/scheduler/validate-scope-for-schedules", [request])).toEqual({ errors: [] });
		const invalidScope = await jsonCall<{ errors: { datasetRid: string }[] }>("/scheduler/validate-scope-for-schedules", [{ ...request, projectRids: [], tokenMode: "PROJECT_TOKEN" }]);
		expect(invalidScope.errors.map((entry) => entry.datasetRid)).toContain(products);
		expect(await jsonCall("/scheduler/validate-cron-expression", "0 0 12 * * ?")).toEqual({ error: null });
		expect((await jsonCall<{ error: string }>("/scheduler/validate-cron-expression", "not a cron")).error).toBeString();

		const onBehalf = await jsonCall<Run>(`/scheduler/schedules/${rid}/run-on-behalf`, {}, { "On-Behalf-Of": "scheduler-contract-owner" });
		expect(onBehalf.result.type).toBe("succeeded");
		expect(onBehalf.reason.userTriggered.userId).toBe("scheduler-contract-owner");
		const single = await jsonCall<Run>(`/scheduler/runs/single/${onBehalf.rid}`);
		expect(single).toMatchObject({ rid: onBehalf.rid, scheduleRid: rid, scheduleVersionRid: versionRid });
		const byResult = await jsonCall<Run>(`/scheduler/results/${onBehalf.result.succeeded.resultRid}`);
		expect(byResult).toEqual(single);
		expect((await call("/scheduler/results/ri.scheduler.main.result.missing")).status).toBe(404);
		const rerun = await jsonCall<Run>(`/scheduler/schedules/${rid}/rerun`, { previousRunResultRid: onBehalf.result.succeeded.resultRid });
		expect(rerun.rid).not.toBe(onBehalf.rid);
		expect(rerun.result.succeeded.resultRid).not.toBe(onBehalf.result.succeeded.resultRid);
		const override = await jsonCall<Run>(`/scheduler/schedules/${rid}/run-with-overrides`, { forceBuild: true, runBuild: { branch: "master", jobSpecSelections: [{ type: "single", single: { datasetRid: orders } }], forceBuild: true } });
		expect(override.result.type).toBe("succeeded");
		const runRecords = await kvGet<{ rid: string; buildRid: string }[]>("scheduler", "runs");
		expect(runRecords?.find((record) => record.rid === override.rid)?.buildRid).toBe(override.result.succeeded.resultRid);
		const buildRuns = await kvGet<{ buildRid: string; datasetRid: string }[]>("build2", "runs");
		expect(buildRuns?.find((run) => run.buildRid === onBehalf.result.succeeded.resultRid)?.datasetRid).toBe(products);
		expect(buildRuns?.find((run) => run.buildRid === override.result.succeeded.resultRid)?.datasetRid).toBe(orders);
		const recent = await jsonCall<Record<string, Run[]>>("/scheduler/recent-runs-bulk", { scheduleRids: [rid, "ri.unknown"], maxRunsPerSchedule: 2 });
		expect(recent[rid].map((run) => run.rid)).toEqual([override.rid, rerun.rid]);
		expect(recent["ri.unknown"]).toEqual([]);

		const eventVersion = await jsonCall<Record<string, Schedule>>("/scheduler/update-schedules", { [rid]: { ...request, expectedVersionRidToReplace: versionRid, trigger: { type: "event", event: { event } } } });
		expect(eventVersion[rid].versionRid).not.toBe(versionRid);
		const byEvent = await jsonCall<Schedule[]>("/scheduler/get-schedules-by-event", { events: [event] });
		expect(byEvent.map((value) => value.rid)).toContain(rid);
		const otherEvent = await jsonCall<Schedule[]>("/scheduler/get-schedules-by-event", { events: [{ ...event, transactionCommitted: { datasetRid: products, branch: "other" } }] });
		expect(otherEvent.map((value) => value.rid)).not.toContain(rid);
	} finally {
		await jsonCall("/scheduler/delete-schedules", [rid]);
	}
});

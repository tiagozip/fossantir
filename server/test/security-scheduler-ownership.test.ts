import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import { resources } from "../lib/store";
import scheduler from "../services/scheduler";

registerExtraSeed();

const products = "ri.foundry.main.dataset.products";
const projectRid = resources.find((resource) => resource.type === "compass-project")?.rid as string;

const trigger = { type: "time", time: { time: { cronExpression: "0 0 12 * * ?", timeZone: "UTC" } } };
const action = {
	type: "runBuild",
	runBuild: { branch: "master", jobSpecSelections: [{ type: "single", single: { datasetRid: products } }] },
};

const call = async (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
	const url = new URL(`http://localhost/scheduler/api${path}`);
	const response = await scheduler.handle({
		path: url.pathname,
		url,
		req: new Request(url, { method }),
		method,
		body: async () => body,
	});
	if (!response) throw new Error(`unhandled ${method} ${url.pathname}`);
	return response;
};

const jsonCall = async <T>(path: string, body?: unknown) => {
	const response = await call(path, body);
	expect(response.status).toBe(200);
	return (await response.json()) as T;
};

const attacker = { ...fallbackUser, id: `attacker-${crypto.randomUUID()}`, isAdmin: false };

const createOwnedSchedule = async () => {
	const created = await jsonCall<Record<string, { rid: string; description: string; expired: boolean; attribution: { userId: string } }>>(
		"/scheduler/create-schedules",
		[{ name: `owned ${crypto.randomUUID()}`, description: "original", trigger, action, projectRids: [projectRid], tokenMode: "USER_TOKEN" }],
	);
	return Object.values(created)[0];
};

test("a non-owner non-admin cannot rename another user's schedule", async () => {
	const schedule = await createOwnedSchedule();
	const response = await userContext.run(attacker, () =>
		call("/scheduler/update-schedule-metadatas", { [schedule.rid]: { name: "pwned", description: "pwned" } }),
	);
	expect(response.status).toBe(403);
	const unchanged = await jsonCall<Record<string, { description: string }>>("/scheduler/get-schedules", [schedule.rid]);
	expect(unchanged[schedule.rid].description).toBe("original");
});

test("a non-owner non-admin cannot expire or acquire ownership of another user's schedule", async () => {
	const schedule = await createOwnedSchedule();
	const expireResponse = await userContext.run(attacker, () =>
		call("/scheduler/update-schedule-expiration", { scheduleRids: [schedule.rid], expired: true }),
	);
	expect(expireResponse.status).toBe(403);
	const acquireResponse = await userContext.run(attacker, () =>
		call("/scheduler/acquireOwnership", { scheduleRids: [schedule.rid] }),
	);
	expect(acquireResponse.status).toBe(403);
	const unchanged = await jsonCall<Record<string, { expired: boolean; attribution: { userId: string } }>>(
		"/scheduler/get-schedules",
		[schedule.rid],
	);
	expect(unchanged[schedule.rid].expired).toBe(false);
	expect(unchanged[schedule.rid].attribution.userId).not.toBe(attacker.id);
});

test("a non-owner non-admin cannot enable, disable or delete another user's schedule", async () => {
	const schedule = await createOwnedSchedule();
	for (const path of ["/scheduler/disable-schedules", "/scheduler/enable-schedules", "/scheduler/delete-schedules"]) {
		const response = await userContext.run(attacker, () => call(path, [schedule.rid]));
		expect(response.status).toBe(403);
	}
	const stillThere = await jsonCall<Record<string, unknown>>("/scheduler/get-schedules", [schedule.rid]);
	expect(Object.keys(stillThere)).toContain(schedule.rid);
});

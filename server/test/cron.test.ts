import { expect, test } from "bun:test";
import { nextRunTimes, validateCron, validTimeZone } from "../lib/cron";
import dataHealth from "../services/data-health";

const from = new Date("2026-11-20T10:00:00Z");

test("quartz and unix expressions validate", () => {
	expect(validateCron("0 30 6 * * ?")).toBeUndefined();
	expect(validateCron("*/15 * * * *")).toBeUndefined();
	expect(validateCron("not a cron")).toBeString();
	expect(validateCron("0 61 6 * * ?")).toBeString();
	expect(validateCron("")).toBeString();
});

test("time zones are checked", () => {
	expect(validTimeZone("UTC")).toBe(true);
	expect(validTimeZone("America/Denver")).toBe(true);
	expect(validTimeZone("Mars/Base")).toBe(false);
});

test("next run times follow the expression", () => {
	const times = nextRunTimes("0 30 6 * * ?", "UTC", 3, from);
	expect(times.map((time) => time.toISOString())).toEqual([
		"2026-11-21T06:30:00.000Z",
		"2026-11-22T06:30:00.000Z",
		"2026-11-23T06:30:00.000Z",
	]);
	expect(
		nextRunTimes("*/15 * * * *", "UTC", 2, from).map((time) =>
			time.toISOString(),
		),
	).toEqual(["2026-11-20T10:15:00.000Z", "2026-11-20T10:30:00.000Z"]);
});

test("next run times honour the time zone", () => {
	const [next] = nextRunTimes("0 0 9 * * ?", "America/Denver", 1, from);
	expect(next.toISOString()).toBe("2026-11-20T16:00:00.000Z");
});

test("data-health cron validate and getNextRunTimes endpoints", async () => {
	const validUrl = new URL(
		"http://localhost/data-health/api/cron/validate?schedule=0%2030%206%20*%20*%20%3F",
	);
	const validRes = await dataHealth.handle({
		path: validUrl.pathname,
		url: validUrl,
		req: new Request(validUrl),
		method: "GET",
		body: async () => undefined,
	});
	expect((await validRes?.json()).type).toBe("success");

	const invalidUrl = new URL(
		"http://localhost/data-health/api/cron/validate?schedule=not-a-cron",
	);
	const invalidRes = await dataHealth.handle({
		path: invalidUrl.pathname,
		url: invalidUrl,
		req: new Request(invalidUrl),
		method: "GET",
		body: async () => undefined,
	});
	const invalidBody = (await invalidRes?.json()) as {
		type: string;
		failure?: { error: string };
	};
	expect(invalidBody.type).toBe("failure");
	expect(invalidBody.failure?.error).toBeString();

	const nextUrl = new URL(
		"http://localhost/data-health/api/cron/getNextRunTimes?numberOfRunTimes=3",
	);
	const nextRes = await dataHealth.handle({
		path: nextUrl.pathname,
		url: nextUrl,
		req: new Request(nextUrl, { method: "POST" }),
		method: "POST",
		body: async () => ({ schedule: "0 30 6 * * ?", timeZone: "UTC" }),
	});
	const nextBody = (await nextRes?.json()) as {
		type: string;
		success?: { nextRunTimes: string[] };
	};
	expect(nextBody.type).toBe("success");
	expect(nextBody.success?.nextRunTimes).toHaveLength(3);

	const badNextRes = await dataHealth.handle({
		path: nextUrl.pathname,
		url: nextUrl,
		req: new Request(nextUrl, { method: "POST" }),
		method: "POST",
		body: async () => ({ schedule: "bad cron", timeZone: "UTC" }),
	});
	const badNextBody = (await badNextRes?.json()) as {
		type: string;
		failure?: { error: string };
	};
	expect(badNextBody.type).toBe("failure");
	expect(badNextBody.failure?.error).toBeString();
});


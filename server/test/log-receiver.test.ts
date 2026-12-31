import { beforeAll, beforeEach, expect, test } from "bun:test";
import { migrate } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import logReceiver, { resetLogs } from "../services/log-receiver";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/log-receiver/api${path}`);
	return await logReceiver.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
};

beforeAll(async () => {
	await migrate();
});

beforeEach(resetLogs);

test("ingested logs are retrievable newest first", async () => {
	expect((await call("/logs", "POST", { logs: [{ n: 1 }, { n: 2 }] }))?.status).toBe(204);
	expect((await call("/beacon", "POST", { logs: [{ n: 3 }] }))?.status).toBe(204);
	const body = await (await call("/logs"))?.json();
	expect(body.total).toBe(3);
	expect(body.logs.map((l: any) => l.value.n)).toEqual([3, 2, 1]);
	expect(body.logs[0].userId).toBe(fallbackUser.id);
	const limited = await (await call("/logs?limit=1"))?.json();
	expect(limited.logs).toHaveLength(1);
	expect(limited.total).toBe(3);
});

test("retention keeps the latest 1000", async () => {
	await call("/logs", "POST", { logs: Array.from({ length: 1005 }, (_, n) => ({ n })) });
	const body = await (await call("/logs?limit=1000"))?.json();
	expect(body.total).toBe(1000);
	expect(body.logs[0].value.n).toBe(1004);
	expect(body.logs[999].value.n).toBe(5);
});

test("filters by user and since", async () => {
	await call("/logs", "POST", { logs: [{ n: 1 }] });
	expect((await (await call("/logs?userId=other")).json()).total).toBe(0);
	expect((await (await call(`/logs?userId=${fallbackUser.id}`)).json()).total).toBe(1);
	expect((await (await call("/logs?since=2999-01-01T00:00:00Z")).json()).total).toBe(0);
	expect((await call("/logs?since=nope"))?.status).toBe(400);
	expect((await call("/logs?limit=0"))?.status).toBe(400);
	expect((await call("/logs?limit=1001"))?.status).toBe(400);
});

test("retrieval requires an admin", async () => {
	const res = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("/logs"));
	expect(res?.status).toBe(403);
});

test("invalid envelopes are rejected", async () => {
	expect((await call("/logs", "POST", { logs: [null] }))?.status).toBe(400);
	expect((await call("/logs", "POST", {}))?.status).toBe(400);
	expect((await call("/other", "GET"))).toBeUndefined();
});

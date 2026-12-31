import { expect, test } from "bun:test";
import "./setup";
import { kvGet } from "../db";
import { currentUser } from "../lib/current-user";
import { receivedLogs, resetLogs } from "../services/log-receiver";
import telemetry from "../services/telemetry-logs";

const call = (data: unknown) => {
	const path = "/ai-fde/api/telemetry/logs";
	const url = new URL(path, "http://localhost");
	return telemetry.handle({ path, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => data });
};

test("telemetry logs enter the existing persistent receiver", async () => {
	await resetLogs();
	const logs = [{ content: "first", traceId: "trace-169" }, { content: "second", logLevel: "WARN" }];
	expect((await call({ logs }))?.status).toBe(204);
	expect(receivedLogs().map((entry) => entry.value)).toEqual(logs);
	expect(receivedLogs().every((entry) => entry.userId === currentUser().id)).toBe(true);
	const stored = await kvGet<{ entries: [string, { value: unknown }][] }>("log-receiver", "logs");
	expect(stored?.entries.map(([, entry]) => entry.value)).toEqual(logs);
	expect((await call({ logs: [null] }))?.status).toBe(400);
	expect(receivedLogs()).toHaveLength(2);
	await resetLogs();
});

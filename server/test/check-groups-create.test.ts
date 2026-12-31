import { expect, test } from "bun:test";
import { kvGet } from "../db";
import service from "../services/data-health";

const call = async (path: string, input: unknown) => {
	const url = new URL(`http://localhost/data-health/api${path}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => input,
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

test("create check group persists selected checks and notification configuration", async () => {
	const checkRid = await call("/checks/v2", {
		checkName: "freshness",
		participants: [{ datasetRid: "ri.foundry.main.dataset.group-test", branchId: "master", columnNames: [] }],
	});
	const group = await call("/checkgroups", {
		checkGroupName: "Daily freshness",
		checkGroupIntent: "Verify daily arrivals",
		checkRids: [checkRid, "nonexistent"],
		notifyOnFailureOnly: true,
		notificationSchedule: { schedule: "0 9 * * *", timeZone: "UTC" },
	});
	expect(group.checkGroupName).toBe("Daily freshness");
	expect(group.checkRids).toEqual([checkRid]);
	expect(group.checks[0].checkRid).toBe(checkRid);
	expect(group.checkCount).toBe(1);
	const saved = await kvGet<{ groups: { rid: string; checkGroupName: string; checkGroupIntent: string; notifyOnFailureOnly: boolean; notificationSchedule: unknown }[] }>("data-health", "state");
	expect(saved?.groups.find((entry) => entry.rid === group.rid)).toMatchObject({
		checkGroupName: "Daily freshness",
		checkGroupIntent: "Verify daily arrivals",
		notifyOnFailureOnly: true,
		notificationSchedule: { schedule: "0 9 * * *", timeZone: "UTC" },
	});
});

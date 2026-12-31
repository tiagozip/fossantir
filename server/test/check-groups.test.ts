import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method = "GET", input?: unknown) => {
	const url = new URL(path.startsWith("/data-health/api/") ? path : `/data-health/api${path}`, "http://localhost");
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("check groups retain existing checks and notification settings", async () => {
	const checkRid = await call("/checks/v2", "POST", { checkName: "group freshness", participants: [] });
	const input = {
		checkGroupName: `group-${crypto.randomUUID()}`,
		checkGroupIntent: "daily quality review",
		checkRids: [checkRid, "missing"],
		notifyOnFailureOnly: true,
		notificationSchedule: { schedule: "0 9 * * *", timeZone: "UTC" },
	};
	const group = await call("/data-health/api/checkgroups", "POST", input);
	try {
		expect(group.checkGroupRid).toStartWith("ri.data-health.main.check-group.");
		expect(group).toMatchObject({
			checkGroupName: input.checkGroupName,
			checkGroupIntent: input.checkGroupIntent,
			notifyOnFailureOnly: true,
			notificationSchedule: input.notificationSchedule,
		});
		expect(await call(`/checkgroups/${group.checkGroupRid}`)).toEqual(group);
		const checks = await call(`/checkgroups/${group.checkGroupRid}/checks`);
		expect(checks.map((check: { checkRid: string }) => check.checkRid)).toEqual([checkRid]);
		expect(await call("/checkgroups/bulk/get", "POST", [group.checkGroupRid, "missing"])).toEqual({ [group.checkGroupRid]: group });
	} finally {
		await call(`/checkgroups/${group.checkGroupRid}`, "DELETE");
		await call(`/checks/v2/${checkRid}`, "DELETE");
	}
});

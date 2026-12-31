import { beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { admin, person, sendAs } from "./_as-user";

beforeAll(loadServices);

test("snooze details name the user who snoozed the check, not the reader", async () => {
	const api = "/data-health/api/checks";
	const { data: rid } = await sendAs(admin, "POST", `${api}/v2`, { checkName: "freshness", participants: [{ datasetRid: "ri.foundry.main.dataset.snooze-attribution", branchId: "master", columnNames: [] }] });
	const snoozer = { ...person("snoozer"), isAdmin: true };
	await sendAs(snoozer, "POST", `${api}/state/snooze`, { checksToSnooze: [rid], reason: "maintenance", snoozeUntil: null });
	const details = await sendAs(person("reader"), "POST", `${api}/state/snooze-details`, [rid]);
	expect(details.data[rid].snoozeAttribution.userId).toBe(snoozer.id);
	await sendAs(admin, "POST", `${api}/state/unsnooze`, [rid]);
	await sendAs(admin, "POST", `${api}/state/snooze`, { checksToSnooze: [rid], reason: "again", snoozeUntil: null });
	expect((await sendAs(snoozer, "POST", `${api}/state/snooze-details`, [rid])).data[rid].snoozeAttribution.userId).toBe(admin.id);
});

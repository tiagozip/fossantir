import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { byRid } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { listNotifications } from "../services/notifications";

beforeAll(loadServices);

const request = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/data-health/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const call = async (...args: Parameters<typeof request>) => {
	const response = await request(...args);
	expect(response.status).toBe(200);
	return response.json();
};

const datasetRid = "ri.foundry.main.dataset.flights";
const ruleRequest = (name: string) => ({
	monitorName: name,
	templateRid: "ri.data-health.main.monitor-template.dataset-row-count",
	templateVersion: 1,
	targetType: "DATASET",
	scope: {
		include: {
			type: "base",
			base: { type: "singleTargetScope", singleTargetScope: { target: { rid: datasetRid } } },
		},
	},
	condition: {
		type: "condition",
		condition: {
			thresholds: { HIGH: { double: 1e9, type: "double" } },
			comparator: "LESS_THAN",
			unit: { baseUnit: "NONE" },
		},
	},
});

test("enrollment views persist edits, filter requested views and remove resources", async () => {
	const { monitoringViewRid: rid } = await call("POST", "/monitoring/v2/enrollment-level-views", {
		name: "Enrollment monitoring", description: "initial",
	});
	const { monitoringViewRid: other } = await call("POST", "/monitoring/v2/enrollment-level-views", { name: "Other view" });
	expect(byRid(rid)?.name).toBe("Enrollment monitoring");
	await call("POST", `/monitoring/v2/views/${rid}`, { name: "Renamed", description: "edited" });
	const result = await call("POST", "/monitoring/v2/enrollment-level-views/get", { monitoringViewRids: [rid] });
	expect(result.monitoringViews).toHaveLength(1);
	expect(result.monitoringViews[0]).toMatchObject({ rid, name: "Renamed", description: "edited" });
	expect((await call("POST", "/monitoring/v2/enrollment-level-views/get", { monitoringViewRids: [] })).monitoringViews).toEqual([]);
	expect((await call("POST", "/monitoring/v2/enrollment-level-views/get", {})).monitoringViews.map((view: { rid: string }) => view.rid)).toContain(other);
	expect(byRid(rid)?.description).toBe("edited");
	const group = await call("POST", "/checkgroups", { checkGroupName: "Enrollment checks", checkRids: [] });
	await call("POST", `/monitoring/views/${rid}/check-groups/associate/${group.rid}`);
	await call("POST", `/monitoring/v2/monitoring-view/${rid}/severities/HIGH/actions/subscribe`);
	await call("DELETE", `/monitoring/v2/enrollment-level-views/${rid}`);
	const stored = await kvGet<{ groups: { rid: string; monitoringViewRid: string | null }[]; viewSubscriptions: Record<string, string[]> }>("data-health", "state");
	expect(stored?.groups.find((item) => item.rid === group.rid)?.monitoringViewRid).toBeNull();
	expect(stored?.viewSubscriptions[rid]).toBeUndefined();
	expect(byRid(rid)).toBeUndefined();
	expect((await request("GET", `/monitoring/views/${rid}`)).status).toBe(404);
	expect((await call("POST", "/monitoring/v2/enrollment-level-views/get", { monitoringViewRids: [rid, other] })).monitoringViews.map((view: { rid: string }) => view.rid)).toEqual([other]);
	await call("DELETE", `/monitoring/v2/enrollment-level-views/${other}`);
});

test("default actions drive the available event receiver registry", async () => {
	const { monitoringViewRid: rid } = await call("POST", "/monitoring/v2/views", { name: "Actions" });
	const receiver = { rid: `ri.apollo.main.receiver.${crypto.randomUUID()}`, name: "Local receiver" };
	const action = { eventReceiver: receiver };
	const add = `/monitoring/v2/monitoring-view/${rid}/severities/HIGH/actions/add?triggerUpToAndIncluding=true`;
	await call("POST", add, action);
	await call("POST", add, action);
	const view = (await call("GET", `/monitoring/views/${rid}`)).monitoringView;
	expect(view.defaultActions.HIGH).toHaveLength(1);
	expect(view.defaultActions.HIGH[0]).toMatchObject({ action, triggerUpToAndIncluding: "true" });
	expect((await call("GET", "/monitoring/v2/monitoring-view/apollo-event-receivers")).eventReceivers).toContainEqual(receiver);
	await call("POST", `/monitoring/v2/monitoring-view/${rid}/severities/HIGH/actions/remove`, action);
	expect((await call("GET", "/monitoring/v2/monitoring-view/apollo-event-receivers")).eventReceivers).not.toContainEqual(receiver);
	expect((await call("GET", `/monitoring/views/${rid}`)).monitoringView.defaultActions.HIGH).toEqual([]);
});

test("target queries filter evaluated rules and unsubscribe stops notifications", async () => {
	const { monitoringViewRid: rid } = await call("POST", "/monitoring/v2/views", { name: "Rule filtering" });
	await call("POST", `/monitoring/v2/monitoring-view/${rid}/severities/HIGH/actions/subscribe`);
	const { monitorRules: [rule] } = await call("PUT", `/monitoring/v2/monitoring-view/${rid}/rules`, { requests: [ruleRequest("Original")] });
	const count = () => listNotifications().filter((item) => item.notification.safeArguments.monitoringViewRid === rid).length;
	expect(count()).toBeGreaterThan(0);
	await call("POST", `/monitoring/v2/monitoring-view/${rid}/severities/HIGH/actions/unsubscribe`);
	const before = count();
	const updated = await call("POST", `/monitoring/v2/monitoring-view/${rid}/rules/${rule.rid}`, { monitorName: "Updated", monitorDescription: "Saved description" });
	expect(updated).toMatchObject({ rid: rule.rid, name: "Updated", description: "Saved description" });
	expect(count()).toBe(before);
	const single = await call("POST", "/monitoring/v2/target/rules/v2", { targetRid: datasetRid });
	expect(single.monitorRules[datasetRid].map((value: { rid: string }) => value.rid)).toContain(rule.rid);
	const batch = await call("POST", "/monitoring/v2/targets/rules/v2", { targetRids: { [datasetRid]: [], missing: [] } });
	expect(batch.monitorRules[datasetRid]).toContainEqual(updated);
	expect(batch.monitorRules.missing).toEqual([]);
	const scoped = await call("POST", `/monitoring/v2/monitoring-view/${rid}/rules/targets`, { targetRids: [datasetRid, "missing"] });
	expect(scoped.monitorRules).toEqual({ [datasetRid]: [updated], missing: [] });
	const { monitoringViewRid: other } = await call("POST", "/monitoring/v2/views", { name: "Unrelated" });
	expect((await call("POST", `/monitoring/v2/monitoring-view/${other}/rules/targets`, { targetRids: [datasetRid] })).monitorRules[datasetRid]).toEqual([]);
	const { monitorRules: [kept] } = await call("PUT", `/monitoring/v2/monitoring-view/${other}/rules`, { requests: [ruleRequest("Kept")] });
	await call("DELETE", "/monitoring/v2/monitoring/rules", { monitorRuleRids: [rule.rid] });
	expect((await call("GET", `/monitoring/v2/monitoring-view/${rid}/rules`)).monitorRules).toEqual([]);
	expect((await call("POST", "/monitoring/v2/target/rules/v2", { targetRid: datasetRid })).monitorRules[datasetRid].map((value: { rid: string }) => value.rid)).toContain(kept.rid);
	await call("DELETE", "/monitoring/v2/monitoring/rules", [kept.rid]);
	const stored = await kvGet<{ rules: { rid: string }[]; viewSubscriptions: Record<string, string[]> }>("data-health", "state");
	expect(stored?.rules.some((value) => value.rid === rule.rid)).toBe(false);
	expect(stored?.viewSubscriptions[rid]).toEqual([]);
});

import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { files, resources, schemas, transactions } from "../lib/store";
import { putPoints } from "../lib/ts-points";
import { dispatch, loadServices, type Service } from "../router";
import objectSets from "../services/object-set-service";
import sentinel, { monitorEvents } from "../services/object-sentinel";
import management from "../services/time-series-alert-management";
import validation from "../services/time-series-alert-validation";

beforeAll(loadServices);

const call = async (service: Service, path: string, input: unknown = {}, binary?: Uint8Array) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const request = new Request(url, {
		method: "POST",
		headers: { "content-type": binary ? "application/octet-stream" : "application/json" },
		body: binary ?? JSON.stringify(input),
	});
	const response = await dispatch(request, url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};
const data = async (path: string, input: unknown = {}) => (await call(management, path, input)).json();

test("JSON template instances persist, upsert, paginate, version and complete across versions", async () => {
	const rid = `group-${crypto.randomUUID()}`;
	const original = `/time-series/alert/v0/streaming/update-template-instances/${rid}`;
	const v3 = `/time-series/alert/v0/streaming/update-template-instances/v3/${rid}`;
	expect((await call(management, original, { logicVersion: 1, templateInstances: [{ instanceId: "a", monitorRid: "m1", value: 5 }, { instanceId: "b", monitorRid: "m2", value: 8 }] })).status).toBe(204);
	expect((await call(management, v3, { logicVersion: 1, templateInstances: [{ instanceId: "a", monitorRid: "m1", value: 9 }] })).status).toBe(204);
	for (const path of [`/time-series/alert/v0/streaming/get-template-instances/${rid}`, `/time-series/alert/v0/streaming/get-template-instances/v3/${rid}`]) {
		const first = await data(path, { pageSize: 1 });
		expect(first.logicVersion).toBe(1);
		expect(first.complete).toBe(false);
		expect(first.templateInstances).toEqual([{ instanceId: "a", monitorRid: "m1", value: 9 }]);
		expect(first.nextPageToken).toBe("1");
		expect((await data(path, { pageToken: first.nextPageToken })).templateInstances[0].instanceId).toBe("b");
		expect((await data(path, { monitorRids: ["m2"] })).templateInstances).toEqual([{ instanceId: "b", monitorRid: "m2", value: 8 }]);
		expect((await call(management, path, { pageSize: 0 })).status).toBe(400);
	}
	const complete = `/time-series/alert/v0/streaming/update-template-instances/mark-complete/${rid}`;
	expect((await call(management, complete, { logicVersion: 2 })).status).toBe(400);
	expect((await call(management, complete, { logicVersion: 1 })).status).toBe(204);
	expect((await data(`/time-series/alert/v0/streaming/get-template-instances/${rid}`)).complete).toBe(true);
	expect((await call(management, v3, { logicVersion: 2, templateInstances: [{ instanceId: "c" }] })).status).toBe(204);
	expect((await data(`/time-series/alert/v0/streaming/get-template-instances/v3/${rid}`)).templateInstances).toEqual([{ instanceId: "c" }]);
	expect((await call(management, original, { logicVersion: 1, templateInstances: [] })).status).toBe(400);
	const stored = await kvGet<{ logicVersion: number }>("time-series-alert-instances", rid);
	expect(stored?.logicVersion).toBe(2);
});

test("router dispatches template operations to the persisted management handler", async () => {
	await loadServices();
	const rid = `router-${crypto.randomUUID()}`;
	const send = (path: string, input: unknown) => {
		const url = new URL(`http://localhost/object-sentinel/api${path}`);
		return dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), url, url.pathname);
	};
	expect((await send(`/time-series/alert/v0/streaming/update-template-instances/v3/${rid}`, { logicVersion: 4, templateInstances: [{ instanceId: "routed" }] }))?.status).toBe(204);
	const routed = await send(`/time-series/alert/v0/streaming/get-template-instances/v3/${rid}`, {});
	if (!routed) throw new Error("router did not answer");
	expect((await routed.json()).templateInstances).toEqual([{ instanceId: "routed" }]);
});

test("v2 preserves opaque binary instance snapshots and rejects stale versions", async () => {
	const rid = `binary-${crypto.randomUUID()}`;
	const bytes = new Uint8Array([0, 128, 255, 1, 7]);
	expect((await call(management, `/time-series/alert/v0/streaming/update-template-instances/v2/${rid}/version/2`, {}, bytes)).status).toBe(204);
	const result = await call(management, `/time-series/alert/v0/streaming/get-template-instances/v2/${rid}`);
	expect(result.status).toBe(200);
	expect(result.headers.get("content-type")).toBe("application/octet-stream");
	expect(result.headers.get("x-logic-version")).toBe("2");
	expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes);
	expect((await call(management, `/time-series/alert/v0/streaming/update-template-instances/v2/${rid}/version/1`, {}, bytes)).status).toBe(400);
	expect((await call(management, `/time-series/alert/v0/streaming/update-template-instances/mark-complete/${rid}`, { logicVersion: 2 })).status).toBe(204);
	expect((await kvGet<{ complete: boolean }>("time-series-alert-instances", `${rid}:v2`))?.complete).toBe(true);
});

test("monitor patch and group removal change the existing sentinel registry", async () => {
	const groupRid = `group-${crypto.randomUUID()}`;
	const created = await (await call(sentinel, "/registry/v0/monitors", { name: "before", logic: {}, metadata: { monitorGroupRid: groupRid } })).json();
	const rid = created.locator.rid;
	expect((await call(management, `/time-series/alert/v0/monitor/patch`, { monitorRid: rid, patch: { name: "after", logic: { updated: true } } })).status).toBe(200);
	await call(management, `/time-series/alert/v0/streaming/update-template-instances/${groupRid}`, { logicVersion: 1, templateInstances: [{ instanceId: "a", monitorRid: rid }, { instanceId: "b", monitorRid: "other" }] });
	expect((await call(management, `/time-series/alert/v0/group/remove`, { monitorRid: rid, monitorGroupRid: groupRid })).status).toBe(200);
	const persisted = await kvGet<{ entries: [string, { versions: { name: string; logic: unknown; metadata: Record<string, unknown> }[] }][] }>("object-sentinel", "monitors");
	const latest = persisted?.entries.find(([id]) => id === rid)?.[1].versions.at(-1);
	expect(latest?.name).toBe("after");
	expect(latest?.logic).toEqual({ updated: true });
	expect(latest?.metadata.monitorGroupRid).toBeNull();
	expect((await data(`/time-series/alert/v0/streaming/get-template-instances/${groupRid}`)).templateInstances).toEqual([{ instanceId: "b", monitorRid: "other" }]);
});

test("validate all versions and replay historical crossings with postgres points", async () => {
	const name = `alert_${crypto.randomUUID().slice(0, 8)}`;
	const datasetRid = `ri.foundry.main.dataset.${name}`;
	const now = new Date().toISOString();
	resources.push({ rid: datasetRid, name, type: "dataset", parent: "ri.compass.main.folder.root", createdBy: "test", createdAt: now, updatedAt: now });
	schemas.push({ datasetRid, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: false }] });
	transactions.push({ rid: `${datasetRid}.txn`, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	files.push({ datasetRid, transactionRid: `${datasetRid}.txn`, path: "data.csv", sizeBytes: 5, content: "id\na\n" });
	const set = await (await call(objectSets, "/objectSets/temporary", { objectSet: { type: "base", base: { objectTypeId: name } } })).json();
	const logic = { type: "timeSeries", timeSeries: { objectSetRid: set.objectSetRid, condition: { type: "threshold", operator: "ABOVE", value: 10 } } };
	for (const path of [`/time-series/alert/v0/validate`, `/time-series/alert/v0/validate/v2`, `/time-series/alert/v0/validate/v3`]) {
		expect((await (await call(validation, path, { alertType: "STREAMING", templateDefinition: { inline: logic } })).json()).type).toBe("success");
		expect((await (await call(validation, path, { logic: { ...logic.timeSeries, condition: { type: "absence", durationMs: -1 } } })).json()).errors[0].error.invalidConfiguration.reason).toContain("positive");
	}
	const created = await (await call(sentinel, "/registry/v0/monitors", { name, logic, metadata: { rootObjectTypeRid: name, outputObjectTypeRid: "alerts", outputDatasetRid: datasetRid } })).json();
	const rid = created.locator.rid;
	const t = Date.now() - 60_000;
	await putPoints(`ri.phonograph2-objects.main.object.${name}.a`, [{ t, v: 2 }, { t: t + 1000, v: 12 }, { t: t + 2000, v: 3 }]);
	const replay = await data(`/time-series/alert/v0/streaming/replay`, { rootObjectTypeRid: name, outputObjectTypeRid: "alerts", outputDatasetRid: datasetRid, replayWindow: { type: "fullReplay", fullReplay: {} }, replaySemantic: "RESET_OUTPUT_ON_REPLAY" });
	expect(replay.results[0].evaluated).toBe(3);
	expect(replay.results[0].eventIds).toHaveLength(2);
	expect(monitorEvents.get(rid)?.filter(event => event.triggerType === "replay")).toHaveLength(1);
	expect(monitorEvents.get(rid)?.some(event => event.triggerType === "recovered")).toBe(true);
	const partial = await data(`/time-series/alert/v0/streaming/replay`, { monitorRid: rid, replayWindow: { type: "partialReplay", partialReplay: { durationMillis: 1 } }, replaySemantic: "DO_NOT_RESET_OUTPUTS_ON_REPLAY" });
	expect(partial.results[0].evaluated).toBe(0);
});

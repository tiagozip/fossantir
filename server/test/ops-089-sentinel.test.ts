import { expect, test } from "bun:test";
import { currentUser, userContext } from "../lib/current-user";
import type { Ctx, Service } from "../router";
import objectSets from "../services/object-set-service";
import sentinel from "../services/object-sentinel";

const call = async (service: Service, method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		method, path: url.pathname, url, req: new Request(url, { method }), body: async () => payload,
	} satisfies Ctx);
	if (!response) throw new Error(`No handler for ${method} ${path}`);
	expect(response.status).toBeGreaterThanOrEqual(200);
	expect(response.status).toBeLessThan(300);
	const text = await response.text();
	return text ? JSON.parse(text) : null;
};
const get = (path: string) => call(sentinel, "GET", `/object-sentinel/api${path}`);
const post = (path: string, body: unknown = {}) => call(sentinel, "POST", `/object-sentinel/api${path}`, body);
const put = (path: string, body: unknown = {}) => call(sentinel, "PUT", `/object-sentinel/api${path}`, body);
const create = (name: string, publishOnCreate = false) => post("/registry/v0/monitors", { name, publishOnCreate });

test("bulk monitor lookups select requested persisted monitors and published versions", async () => {
	const first = (await create("published", true)).locator.rid;
	const draft = (await create("draft")).locator.rid;
	await post(`/registry/v0/monitors/${first}`, { name: "unpublished revision" });
	const latest = await put("/registry/v0/monitors-getMonitors", { monitorRids: [first] });
	expect(latest.monitors[first].name).toBe("unpublished revision");
	expect(latest.monitors[first].metadata.rid).toBe(first);
	expect((await put("/registry/v0/monitors-getMonitors", { monitorRids: [draft] })).monitors[draft].name).toBe("draft");
	expect((await put("/registry/v0/monitors-getMonitors", { monitorRids: [] })).monitors).toEqual({});
	expect((await put("/registry/v0/monitors-getMonitors", { monitorRids: ["missing"] })).monitors).toEqual({});
	const published = await post("/registry/v0/monitors/published", { monitorRids: [first, draft, "missing"] });
	expect(published.monitors.map((m: any) => m.name)).toEqual(["published"]);
	expect((await post("/registry/v0/monitors/published", { monitorRids: [draft] })).monitors).toEqual([]);
	expect((await post("/registry/v0/monitors/published", { monitorRids: [] })).monitors).toEqual([]);
});

test("registry versions, branches, references and rebase use the same monitor state", async () => {
	const set = await call(objectSets, "POST", "/object-set-service/api/objectSets/temporary", {
		objectSet: { type: "static", static: { objectRids: [] } },
	});
	const objectSetRid = set.objectSetRid;
	const created = await post("/registry/v0/monitors", {
		name: "main monitor",
		logic: { type: "event", event: { eventType: { type: "notSavedObjectSetEvent", notSavedObjectSetEvent: { objectSetRid, eventType: { type: "added" } } } } },
		metadata: { branchRid: "master" }, publishOnCreate: true,
	});
	const rid = created.locator.rid;
	const version = await post(`/registry/v0/monitors/${rid}`, {
		name: "branch monitor", logic: { type: "function", function: { functionRid: "fn-a", version: "1" } }, metadata: { branchRid: "dev" },
	});
	expect(version.locator.version).toBe(2);
	expect((await get(`/registry/v0/monitors/${rid}/versions?branchRid=dev`)).entries.map((entry: any) => entry.monitorVersionData.name)).toEqual(["branch monitor", "main monitor"]);
	expect((await get(`/registry/v0/monitors/${rid}/versions/2`)).monitor.name).toBe("branch monitor");
	expect((await get(`/registry/v0/monitors/${rid}/published`)).monitor.name).toBe("main monitor");
	const branches = await get(`/registry/v0/all-branches/${rid}`);
	expect(branches.branches.map((b: any) => b.branchRid)).toEqual(["master", "dev"]);
	expect((await post("/registry/v0/all-branches-bulk", { monitorRids: [rid] })).results[rid]).toEqual(branches.branches);
	expect((await put("/registry/v0/monitors-getVersions", { monitorRids: [rid] })).versions.map((v: any) => v.metadata.version)).toEqual([1, 2]);
	expect((await put("/registry/v0/monitors-getVersions-v2", { monitorLocators: [{ rid }] })).versions.map((v: any) => v.name)).toEqual(["main monitor", "branch monitor"]);
	expect((await post("/registry/v0/get-monitor-inputs", { monitorRid: rid })).inputs).toContainEqual({ type: "objectSetRid", rid: objectSetRid });
	expect((await get(`/registry/v0/monitors-getLiveEvaluationInformation/${objectSetRid}`)).canEvaluateLive).toBe(true);
	expect((await get("/registry/v0/monitors-getLiveEvaluationInformation/missing-set")).canEvaluateLive).toBe(false);
	expect((await post("/registry/v0/get-automation-changes", { monitorRid: rid, branchRid: "dev" })).changes).toEqual([]);
	await post(`/registry/v0/monitors/${rid}/versions/2/publish`);
	expect((await get(`/registry/v0/monitors/${rid}/published`)).monitor.name).toBe("branch monitor");
	const update = await post("/registry/v0/bulk-update-references", {
		monitorRids: [rid, "missing"], functionReplacementStrategies: { "fn-a": { type: "targetVersion", targetVersion: "2" } }, branch: "dev",
	});
	expect(update.monitorUpdateResponses[rid].type).toBe("success");
	expect(update.monitorUpdateResponses.missing.type).toBe("failure");
	expect((await get(`/registry/v0/monitors/${rid}/versions/2`)).monitor.logic.function.version).toBe("2");
	await post("/registry/v0/rebase-automation", { monitorRid: rid, branchRid: "dev", rebasingStrategy: { type: "useLatestFromMain", useLatestFromMain: {} } });
	expect((await get(`/registry/v0/monitors/${rid}/versions?branchRid=dev`)).entries).toHaveLength(3);
	expect((await get(`/registry/v0/monitors/${rid}/versions/3`)).monitor.name).toBe("main monitor");
	expect((await post("/registry/v0/get-automation-changes", { monitorRid: rid, branchRid: "dev" })).changes).toEqual([]);
});

test("mute, disable and ownership operations update the selected monitor and user", async () => {
	const rid = (await create("ownership", true)).locator.rid;
	const untouched = (await create("untouched", true)).locator.rid;
	expect((await get(`/registry/v0/monitors-muteForSelf/${rid}`)).isMutedForSelf).toBe(true);
	expect((await get(`/registry/v0/monitors-unmuteForSelf/${rid}`)).isMutedForSelf).toBe(false);
	await post(`/registry/v0/monitors-muteOnBehalfOf/${rid}`, { userId: "another-user" });
	const other = { ...currentUser(), id: "another-user" };
	expect((await userContext.run(other, () => get(`/registry/v0/monitors-getMonitorStatus/${rid}`))).isMutedForSelf).toBe(true);
	expect((await get(`/registry/v0/monitors-getMonitorStatus/${rid}`)).isMutedForSelf).toBe(false);
	await post(`/registry/v0/disable/${rid}`, { disable: true });
	expect((await get(`/registry/v0/monitors-getMonitorStatus/${rid}`)).isDisabled).toBe(true);
	await post(`/registry/v0/disable/${rid}`, { disable: false });
	expect((await get(`/registry/v0/monitors-getMonitorStatus/${rid}`)).isDisabled).toBe(false);
	await userContext.run({ ...currentUser(), id: "owner-one" }, () => post(`/registry/v0/take-ownership/${rid}`));
	expect((await get(`/registry/v0/monitors/${rid}/versions/1`)).monitor.metadata.owner).toBe("owner-one");
	await userContext.run({ ...currentUser(), id: "owner-two" }, () => post(`/registry/v0/take-ownership-v2/${rid}`));
	expect((await get(`/registry/v0/monitors/${rid}/versions/1`)).monitor.metadata.owner).toBe("owner-two");
	const bulk = await post("/registry/v0/bulk-take-ownership", { monitorRids: [rid] });
	expect(bulk.monitorRids).toEqual([rid]);
	expect((await get(`/registry/v0/monitors/${rid}/versions/1`)).monitor.metadata.owner).toBe(currentUser().id);
	expect((await get(`/registry/v0/monitors/${untouched}/versions/1`)).monitor.metadata.owner).toBeUndefined();
});

test("timeseries configuration writes are returned by the requested monitor group", async () => {
	const rid = (await create("timeseries")).locator.rid;
	const untouched = (await create("not timeseries")).locator.rid;
	const one = { newConfiguration: { interval: 30 } };
	const two = { newConfiguration: { interval: 60 } };
	await post(`/registry/v0/update-timeseries-job-configuration/${rid}`, one);
	await post(`/registry/v0/monitors/${rid}/versions/1/publish`);
	expect((await post("/registry/v0/get-streaming-timeseries-monitor-group", { monitorRids: [rid, untouched] })).values).toEqual([{ monitorRid: rid, configuration: one }]);
	await post(`/registry/v0/update-timeseries-job-configuration-v2/${rid}`, two);
	expect((await post("/registry/v0/get-streaming-timeseries-monitor-group", { monitorRids: [rid] })).values).toEqual([{ monitorRid: rid, configuration: two }]);
	expect((await get(`/registry/v0/monitors/${rid}/versions/1`)).monitor.metadata.timeseriesJobConfiguration).toEqual(two);
});

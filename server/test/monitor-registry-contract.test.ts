import { beforeAll, expect, test } from "bun:test";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const registry = "/object-sentinel/api/registry/v0";
const request = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${registry}${path}`);
	const response = await dispatch(
		new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) }),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
const call = async (method: string, path: string, input?: unknown) => {
	const response = await request(method, path, input);
	expect(response.status).toBeLessThan(300);
	const text = await response.text();
	return text ? JSON.parse(text) : undefined;
};
const create = async (name: string, input: Record<string, unknown> = {}) =>
	(await call("POST", "/monitors", { name, logic: {}, publishOnCreate: true, ...input })).locator.rid as string;
const update = (rid: string, input: Record<string, unknown>) => call("POST", `/monitors/${rid}`, input);
const published = async (rid: string, branchRid?: string) =>
	(await call("GET", `/monitors/${rid}/published${branchRid ? `?branchRid=${branchRid}` : ""}`)).monitor;
const status = (rid: string) => call("GET", `/monitors-getMonitorStatus/${rid}`);
const branch = () => `ri.branch.main.branch.${crypto.randomUUID()}`;
const member = (): CurrentUser => ({ ...fallbackUser, id: `monitor-${crypto.randomUUID()}`, isAdmin: false, roles: [] });

test("bulk get keys monitors by rid", async () => {
	const first = await create("first");
	const second = await create("second");
	const { monitors } = await call("PUT", "/monitors-getMonitors", { monitorRids: [first, second, "missing"] });
	expect(Object.keys(monitors).sort()).toEqual([first, second].sort());
	expect(monitors[first]).toMatchObject({ name: "first", version: 1, metadata: { rid: first } });
});

test("publishOnUpdate makes the saved version live", async () => {
	const rid = await create("before");
	await update(rid, { name: "draft", metadata: {} });
	expect((await published(rid)).name).toBe("before");
	await update(rid, { name: "after", metadata: {}, publishOnUpdate: true });
	expect(await published(rid)).toMatchObject({ name: "after", version: 3 });
});

test("branch updates stay on their branch", async () => {
	const rid = await create("main");
	const branchRid = branch();
	await update(rid, { name: "on branch", metadata: { branchRid }, publishOnUpdate: true });
	expect((await published(rid)).name).toBe("main");
	expect((await published(rid, branchRid)).name).toBe("on branch");
	await update(rid, { name: "main again", metadata: {}, publishOnUpdate: true });
	expect((await published(rid)).name).toBe("main again");
	expect((await published(rid)).metadata.branchRid).toBeUndefined();
	const onBranch = await call("PUT", "/monitors-getMonitors", { monitorRids: [rid], branchRid });
	expect(onBranch.monitors[rid].name).toBe("on branch");
	const onMain = await call("PUT", "/monitors-getMonitors", { monitorRids: [rid] });
	expect(onMain.monitors[rid].name).toBe("main again");
});

test("version history pages newest first with who changed each version", async () => {
	const editor = member();
	const rid = await userContext.run(editor, async () => {
		const created = await create("one");
		await update(created, { name: "two" });
		return created;
	});
	await update(rid, { name: "three" });
	const first = await call("GET", `/monitors/${rid}/versions?pageSize=2`);
	expect(first.entries.map((entry: any) => entry.monitorVersionData.name)).toEqual(["three", "two"]);
	expect(first.entries[0].monitorVersionData).toMatchObject({ version: 3, metadata: { rid } });
	expect(first.entries.map((entry: any) => entry.modifiedBy)).toEqual([fallbackUser.id, editor.id]);
	expect(Number.isNaN(Date.parse(first.entries[0].modifiedAt))).toBe(false);
	const next = await call("GET", `/monitors/${rid}/versions?pageSize=2&pageToken=${first.nextPageToken}`);
	expect(next.entries.map((entry: any) => entry.monitorVersionData.name)).toEqual(["one"]);
	expect(next.nextPageToken).toBeNull();
});

test("disable and take ownership reach the live version when a draft is newer", async () => {
	const rid = await create("live");
	await update(rid, { name: "draft" });
	await call("POST", `/disable/${rid}`, { disable: true });
	expect((await status(rid)).isDisabled).toBe(true);
	expect((await published(rid)).metadata.disabled.isDisabledIndefinitely).toBe(true);
	await call("POST", `/disable/${rid}`, { disable: false });
	expect((await status(rid)).isDisabled).toBe(false);
	const owner = { ...fallbackUser, id: `owner-${crypto.randomUUID()}` };
	await userContext.run(owner, () => call("POST", `/take-ownership-v2/${rid}`));
	expect((await published(rid)).metadata.owner).toBe(owner.id);
	await call("POST", "/bulk-take-ownership", { monitorRids: [rid] });
	expect((await published(rid)).metadata.owner).toBe(fallbackUser.id);
	await userContext.run(member(), async () => {
		expect((await request("POST", `/disable/${rid}`, { disable: true })).status).toBe(404);
		expect((await request("POST", `/take-ownership-v2/${rid}`)).status).toBe(404);
	});
	expect((await status(rid)).isDisabled).toBe(false);
	expect((await published(rid)).metadata.owner).toBe(fallbackUser.id);
});

test("disabling on a branch leaves the main automation running", async () => {
	const rid = await create("main");
	const branchRid = branch();
	await update(rid, { name: "on branch", metadata: { branchRid }, publishOnUpdate: true });
	await call("POST", `/disable/${rid}?branchRid=${branchRid}`, { disable: true, branchRid });
	expect((await status(rid)).isDisabled).toBe(false);
	expect((await published(rid, branchRid)).metadata.disabled.isDisabledIndefinitely).toBe(true);
	const untouched = branch();
	expect((await request("POST", `/disable/${rid}`, { disable: true, branchRid: untouched })).status).toBe(204);
	expect((await status(rid)).isDisabled).toBe(false);
	expect((await published(rid, untouched)).metadata.disabled.isDisabledIndefinitely).toBe(true);
});

test("search returns only monitors on the requested object set and records no runs", async () => {
	const versionedObjectSetRid = `ri.object-set.main.versioned-object-set.${crypto.randomUUID()}`;
	const logic = { type: "event", event: { objectSet: { versionedObjectSetRid } } };
	const wanted = await create("wanted", { logic });
	const other = await create("other");
	const before = (await status(wanted)).lastEvent.eventId;
	const { monitors } = await call("PUT", "/monitors-search", {
		filter: { type: "versionedObjectSetRidFilter", versionedObjectSetRidFilter: { versionedObjectSetRid } },
	});
	expect(monitors.map((monitor: any) => monitor.metadata.rid)).toEqual([wanted]);
	expect(monitors.map((monitor: any) => monitor.metadata.rid)).not.toContain(other);
	expect((await status(wanted)).lastEvent.eventId).toBe(before);
});

test("timeseries job configuration is readable from the monitor status", async () => {
	const rid = await create("series");
	expect((await status(rid)).timeseriesStatus).toBeNull();
	await update(rid, { name: "draft" });
	const batch = { transformProfiles: ["small"] };
	await call("POST", `/update-timeseries-job-configuration-v2/${rid}`, { type: "batch", batch: { newConfiguration: batch } });
	expect((await status(rid)).timeseriesStatus).toMatchObject({ jobConfiguration: batch, monitorsSharingSameJob: [] });
	const streaming = { flinkProfiles: ["large"] };
	await call("POST", `/update-timeseries-job-configuration-v2/${rid}`, { type: "streaming", streaming: { newConfiguration: streaming } });
	expect((await status(rid)).timeseriesStatus.streamingJobConfiguration).toEqual(streaming);
});

test("automation changes appear only when main moved after the branch was cut", async () => {
	const rid = await create("main");
	const branchRid = branch();
	const changes = async () => (await call("POST", "/get-automation-changes", { monitorRid: rid, branchRid })).changes;
	await update(rid, { name: "on branch", metadata: { branchRid } });
	expect(await changes()).toEqual([]);
	await update(rid, { name: "main moved", metadata: {} });
	expect(await changes()).toHaveLength(1);
	await call("POST", "/rebase-automation", { monitorRid: rid, branchRid, rebasingStrategy: { type: "keepExistingVersionOnBranch", keepExistingVersionOnBranch: {} } });
	expect(await changes()).toEqual([]);
});

test("bulk reference updates report each monitor and reach the live version", async () => {
	const logic = { type: "function", function: { functionRid: "fn-a", version: "1" } };
	const rid = await create("uses function", { logic });
	const unrelated = await create("unrelated");
	await update(rid, { name: "draft" });
	const input = { monitorRids: [rid, unrelated, "missing"], functionReplacementStrategies: { "fn-a": { type: "targetVersion", targetVersion: "2" } } };
	const denied = await userContext.run(member(), () => call("POST", "/bulk-update-references", input));
	expect(denied.monitorUpdateResponses[rid]).toMatchObject({ type: "failure", failure: { type: "permissionDenied" } });
	expect((await published(rid)).logic.function.version).toBe("1");
	const { monitorUpdateResponses } = await call("POST", "/bulk-update-references", input);
	expect(monitorUpdateResponses[rid].type).toBe("success");
	expect(monitorUpdateResponses[unrelated].type).toBe("noChange");
	expect(monitorUpdateResponses.missing).toMatchObject({ type: "failure", failure: { type: "notFound" } });
	expect((await published(rid)).logic.function.version).toBe("2");
});

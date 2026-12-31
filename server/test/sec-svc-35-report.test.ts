import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.rp-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

let owner: CurrentUser;
let outsider: CurrentUser;
let viewer: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
};

const upload = async (user: CurrentUser, path: string, bytes: string) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "text/plain" }, body: bytes });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	owner = as(await createUser({ username: `rp-owner-${suffix}`, isAdmin: false }));
	outsider = as(await createUser({ username: `rp-outsider-${suffix}`, isAdmin: false }));
	viewer = as(await createUser({ username: `rp-viewer-${suffix}`, isAdmin: false }));
	const time = new Date().toISOString();
	resources.push({ rid: project, name: `rp-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: time, updatedAt: time });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const createReport = async () => {
	const response = await call(owner, "POST", "/foundry-report/api/service/v1/create", { title: `Report ${suffix}`, parentRid: project });
	expect(response.status).toBe(200);
	return (await response.json()).reportRid as string;
};

test("a report attachment is not readable, trashable or deletable by another user", async () => {
	const rid = await createReport();
	const uploaded = await upload(owner, `/foundry-report/api/attachments/upload/v2/${rid}?filename=secret.txt`, "classified");
	expect(uploaded.status).toBe(200);
	const attachmentRid = (await uploaded.json()).attachmentRid as string;

	const mine = await call(owner, "GET", `/foundry-report/api/attachments/${attachmentRid}`);
	expect(mine.status).toBe(200);
	expect(await mine.text()).toBe("classified");

	const stolen = await call(outsider, "GET", `/foundry-report/api/attachments/${attachmentRid}`);
	expect(stolen.status).toBeGreaterThanOrEqual(400);
	expect(await stolen.text()).not.toContain("classified");

	const metadata = await call(outsider, "GET", `/foundry-report/api/attachments/${attachmentRid}/metadata`);
	expect(metadata.status).toBeGreaterThanOrEqual(400);

	const trashed = await call(outsider, "POST", `/foundry-report/api/attachments/${attachmentRid}/trash`, { trashStatus: true });
	expect(trashed.status).toBeGreaterThanOrEqual(400);

	const deleted = await call(outsider, "DELETE", `/foundry-report/api/attachments/${attachmentRid}`);
	expect(deleted.status).toBeGreaterThanOrEqual(400);

	const still = await call(owner, "GET", `/foundry-report/api/attachments/${attachmentRid}`);
	expect(still.status).toBe(200);
	expect(await still.text()).toBe("classified");
});

test("a viewer can read a report attachment but cannot trash or delete it", async () => {
	const rid = await createReport();
	const uploaded = await upload(owner, `/foundry-report/api/attachments/upload/v2/${rid}?filename=chart.png`, "chart bytes");
	const attachmentRid = (await uploaded.json()).attachmentRid as string;
	const read = await call(viewer, "GET", `/foundry-report/api/attachments/${attachmentRid}`);
	expect(read.status).toBe(200);
	expect(await read.text()).toBe("chart bytes");
	expect((await call(viewer, "POST", `/foundry-report/api/attachments/${attachmentRid}/trash`, { trashStatus: true })).status).toBeGreaterThanOrEqual(400);
	expect((await call(viewer, "DELETE", `/foundry-report/api/attachments/${attachmentRid}`)).status).toBeGreaterThanOrEqual(400);
	const upload2 = await upload(viewer, `/foundry-report/api/attachments/upload/v2/${rid}?filename=x.txt`, "x");
	expect(upload2.status).toBeGreaterThanOrEqual(400);
});

test("an unnamed attachment upload is only readable by its uploader", async () => {
	const uploaded = await upload(owner, "/foundry-report/api/attachments/upload/orphan.txt", "orphan secret");
	expect(uploaded.status).toBe(200);
	const attachmentRid = (await uploaded.json()) as string;
	expect((await call(owner, "GET", `/foundry-report/api/attachments/${attachmentRid}`)).status).toBe(200);
	const stolen = await call(outsider, "GET", `/foundry-report/api/attachments/${attachmentRid}`);
	expect(stolen.status).toBeGreaterThanOrEqual(400);
	expect(await stolen.text()).not.toContain("orphan secret");
});

test("operational transform apply needs write access on the report, not just read", async () => {
	const rid = await createReport();
	const added = await call(owner, "POST", `/foundry-report/api/service/v1/${rid}/add`, { widgetType: "TEXT", widgetState: { version: "0.2.0", contentV2: { ops: [{ insert: "owner text" }] } } });
	expect(added.status).toBe(200);
	const widgetId = (await added.json()).widgetId as string;

	const readable = await call(viewer, "GET", `/foundry-report/api/ot/artifact/_load/${rid}`);
	expect(readable.status).toBe(200);
	const applied = await call(viewer, "POST", `/foundry-report/api/ot/artifact/_apply/${rid}`, [
		{ type: "REPORT/UPDATE_WIDGET_STATE/V0", payload: { widgetId, newState: { version: "0.2.0", contentV2: { ops: [{ insert: "tampered by outsider" }] } } } },
	]);
	expect(applied.status).toBeGreaterThanOrEqual(400);

	const after = await call(owner, "GET", `/foundry-report/api/service/v1/${rid}`);
	expect(after.status).toBe(200);
	const widgetState = (await after.json()).state.widgets[widgetId].widgetState;
	expect(widgetState.contentV2.ops).toEqual([{ insert: "owner text" }]);
});

test("the report list only returns reports the caller may read", async () => {
	const rid = await createReport();
	const listed = await call(outsider, "GET", "/foundry-report/api/service/v1/list");
	expect(listed.status).toBe(200);
	const entries = (await listed.json()) as { rid: string }[];
	expect(entries.map((entry) => entry.rid)).not.toContain(rid);
});

const big = (data: Record<string, unknown>) => ({ ...data, padding: "x".repeat(1_100_000) });

const callSized = async (user: CurrentUser, method: string, path: string, data: unknown) => {
	const text = JSON.stringify(data);
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json", "content-length": String(text.length) }, body: text });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
};

test("report rids carried in a large body still need access", async () => {
	const rid = await createReport();
	const added = await call(owner, "POST", `/foundry-report/api/service/v1/${rid}/add`, { widgetType: "TEXT", widgetState: { version: "0.2.0", contentV2: { ops: [{ insert: "owner only" }] } } });
	const widgetId = (await added.json()).widgetId as string;

	const read = await callSized(outsider, "POST", "/foundry-report/api/service/v2/get/state", big({ reportRid: rid }));
	expect(read.status).toBeGreaterThanOrEqual(400);
	expect(await read.text()).not.toContain("owner only");

	const replaced = await callSized(viewer, "POST", "/foundry-report/api/service/v2/replace/state", big({ reportRid: rid, state: { widgets: {}, layout: { rows: {}, rowOrder: [] } } }));
	expect(replaced.status).toBeGreaterThanOrEqual(400);

	const overwritten = await callSized(outsider, "POST", "/foundry-report/api/service/v1/create", big({ rid, title: "hijacked" }));
	expect(overwritten.status).toBeGreaterThanOrEqual(400);

	const locked = await callSized(outsider, "POST", "/foundry-report/api/report-lock/lock-elements", big({ reportRid: rid, locks: [{ widgetId }] }));
	expect(locked.status).toBeGreaterThanOrEqual(400);

	const after = await call(owner, "GET", `/foundry-report/api/service/v1/${rid}`);
	const report = await after.json();
	expect(report.title).toBe(`Report ${suffix}`);
	expect(Object.keys(report.state.widgets)).toContain(widgetId);
});

test("creating a report cannot reuse the rid of an existing report", async () => {
	const rid = await createReport();
	const again = await call(owner, "POST", "/foundry-report/api/service/v1/create", { rid, title: "second" });
	expect(again.status).toBeGreaterThanOrEqual(400);
	expect((await (await call(owner, "GET", `/foundry-report/api/service/v1/${rid}`)).json()).title).toBe(`Report ${suffix}`);
});

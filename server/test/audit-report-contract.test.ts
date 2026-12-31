import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { byRid, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.arc-${suffix}`;
const copies = `ri.compass.main.folder.arc-copies-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let editor: CurrentUser;
let outsider: CurrentUser;

const person = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `arc-${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/foundry-report/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = await person("owner");
	viewer = await person("viewer");
	editor = await person("editor");
	outsider = await person("outsider");
	const time = new Date().toISOString();
	for (const rid of [project, copies])
		resources.push({ rid, name: rid, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: time, updatedAt: time });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
		{ role: "compass:edit", principal: { type: "USER", id: editor.id } },
	];
	state.roleGrants[copies] = [{ role: "compass:manage", principal: { type: "USER", id: editor.id } }];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	for (const rid of [project, copies]) {
		delete state.roleGrants[rid];
		resources.splice(resources.findIndex((resource) => resource.rid === rid), 1);
	}
});

const createReport = async (extra: Record<string, unknown> = {}) => {
	const response = await call(owner, "POST", "/service/v1/create", { name: `Report ${suffix}`, parentFolderId: project, ...extra });
	expect(response.status).toBe(200);
	return (await response.json()).rid as string;
};

test("duplicating a widget returns the duplicatedWidget the client inserts", async () => {
	const rid = await createReport();
	const { widgetId } = await (await call(owner, "POST", `/service/v1/${rid}/add`, {
		widgetType: "TEXT", title: "Notes", widgetState: { version: "0.2.0", contentV2: { ops: [{ insert: "hello" }] } },
	})).json();
	const copy = await (await call(viewer, "GET", `/service/v1/${rid}/duplicate/widget/${widgetId}`)).json();
	expect(copy.duplicatedWidget).toMatchObject({
		type: "TEXT",
		metadata: { title: "Notes" },
		widgetState: { contentV2: { ops: [{ insert: "hello" }] } },
	});
	expect((await call(outsider, "GET", `/service/v1/${rid}/duplicate/widget/${widgetId}`)).status).toBe(403);
});

test("a duplicated report lands in the chosen folder and belongs to the person who copied it", async () => {
	const rid = await createReport();
	const response = await call(editor, "POST", `/service/v1/${rid}/duplicate`, { parentFolderId: copies, name: "Mine" });
	expect(response.status).toBe(200);
	const { reportRid, reportState } = await response.json();
	expect(byRid(reportRid)).toMatchObject({ name: "Mine", parent: copies, createdBy: editor.id });
	expect(reportState.metadata.creatorUserId).toBe(editor.id);
	expect(byRid(rid)).toMatchObject({ parent: project, createdBy: owner.id });
	expect((await call(outsider, "POST", `/service/v1/${rid}/duplicate`, { parentFolderId: copies })).status).toBe(403);
});

test("creating a report cannot attribute it to someone else", async () => {
	const rid = await createReport({ reportState: { widgets: {}, metadata: { creatorUserId: viewer.id } } });
	expect(byRid(rid)?.createdBy).toBe(owner.id);
	const stored = await (await call(owner, "POST", "/service/v2/get/state", { reportRid: rid })).json();
	expect(stored.metadata.creatorUserId).toBe(owner.id);
});

test("an autosaved report is filed beside its context resource, not inside it", async () => {
	const context = await createReport();
	const { rid } = await (await call(owner, "POST", "/service/v1/create-autosaved", { name: "Autosaved", contextRid: context })).json();
	expect(byRid(rid)?.parent).toBe(project);
});

test("report access reflects what the caller may do", async () => {
	const rid = await createReport();
	const access = async (user: CurrentUser) => (await call(user, "GET", `/service/v1/${rid}/access`)).json();
	expect(await access(owner)).toMatchObject({ canView: true, canEdit: true, canShare: true, canUploadAttachment: true });
	expect(await access(viewer)).toMatchObject({ canView: true, canEdit: false, canShare: false, canUploadAttachment: false });
	expect((await call(outsider, "GET", `/service/v1/${rid}/access`)).status).toBe(403);
});

test("restoring an unknown snapshot is refused and leaves the report alone", async () => {
	const rid = await createReport();
	const { snapshotTimes: [first] } = await (await call(owner, "GET", `/service/v2/${rid}/snapshots`)).json();
	await call(owner, "POST", `/service/v1/${rid}/add`, { widgetType: "PAGE_BREAK", widgetState: { version: "0.0.1" } });
	const missing = await call(owner, "POST", `/service/v2/${rid}/restore`, { timestamp: "1999-01-01T00:00:00.000Z" });
	expect(missing.status).toBe(400);
	const restored = await (await call(owner, "POST", `/service/v2/${rid}/restore`, { timestamp: first })).json();
	expect(Object.values(restored.widgets).some((widget) => (widget as { type: string }).type === "PAGE_BREAK")).toBe(false);
	expect((await call(viewer, "POST", `/service/v2/${rid}/restore`, { timestamp: first })).status).toBe(403);
});

test("creating a report applies the markings the client asked for", async () => {
	const stored = await kvGet<{ markings?: unknown[] }>("multipass-markings", "state");
	const held = crypto.randomUUID();
	const unheld = crypto.randomUUID();
	const marking = (id: string, access: string[]) => ({ id, categoryId: "audit", isDeleted: false, access });
	await kvSet("multipass-markings", "state", { categories: [], ...stored, markings: [...(stored?.markings ?? []), marking(held, [owner.id]), marking(unheld, [])] });
	try {
		const create = (id: string) => call(owner, "POST", `/service/v1/create?markings=${id}`, { name: `Marked ${suffix}`, parentFolderId: project });
		const created = await create(held);
		expect(created.status).toBe(200);
		const { rid } = await created.json();
		expect(byRid(rid)?.markings).toEqual([held]);
		expect((await call(viewer, "GET", `/service/v1/${rid}/access`)).status).toBe(403);
		expect((await create(unheld)).status).toBe(400);
	} finally {
		await kvSet("multipass-markings", "state", stored ?? { categories: [], markings: [] });
	}
});

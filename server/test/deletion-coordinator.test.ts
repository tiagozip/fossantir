import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { byRid, resources } from "../lib/store";
import type { Ctx } from "../router";
import { trashedRids } from "../services/compass";
import deletionCoordinator from "../services/deletion-coordinator";
import workspace from "../services/workspace";

const call = async (method: string, pathWithQuery: string, body?: unknown) => {
	const url = new URL(`http://localhost${pathWithQuery}`);
	const ctx: Ctx = {
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	};
	const res = await deletionCoordinator.handle(ctx);
	expect(res).toBeDefined();
	if (!res) throw new Error(`No response for ${method} ${pathWithQuery}`);
	return {
		status: res.status,
		json: res.status === 204 ? async () => null : () => res.json(),
	};
};

test("GET /deletion-coordinator/api/deletion-contexts/feature-flags returns deletionContextView", async () => {
	const res = await call(
		"GET",
		"/deletion-coordinator/api/deletion-contexts/feature-flags",
	);
	expect(res.status).toBe(200);
	const data = await res.json();
	expect(data).toEqual({ deletionContextView: true });
	const url = new URL("http://localhost/workspace/api/user-settings/user-feature-flag-setting");
	const setFlag = (enabled: boolean) => workspace.handle({
		url,
		path: url.pathname,
		method: "PUT",
		req: new Request(url, { method: "PUT" }),
		body: async () => ({ flagId: "deletionContextView", enabled }),
	});
	await setFlag(false);
	try {
		const disabled = await call("GET", "/deletion-coordinator/api/deletion-contexts/feature-flags");
		expect(disabled.status).toBe(200);
		expect(await disabled.json()).toEqual({ deletionContextView: false });
	} finally {
		await setFlag(true);
	}
});

test("GET /deletion-coordinator/api/deletion-contexts/{rid}/namespaces returns home namespace", async () => {
	const createRes = await call(
		"POST",
		"/deletion-coordinator/api/deletion-contexts",
		{
			name: "Delete Demo",
			description: "cleanup",
			seed: { type: "project", project: "ri.compass.main.folder.proj-demo" },
		},
	);
	expect(createRes.status).toBe(200);
	const created = await createRes.json();
	expect(typeof created.rid).toBe("string");

	const nsRes = await call(
		"GET",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/namespaces`,
	);
	expect(nsRes.status).toBe(200);
	const nsData = await nsRes.json();
	expect(nsData).toEqual(["ri.compass.main.folder.home"]);
});

test("GET /deletion-coordinator/api/deletion-contexts/{rid}/enrollments/{enrollmentRid} returns enrollment details", async () => {
	const createRes = await call(
		"POST",
		"/deletion-coordinator/api/deletion-contexts",
		{
			name: "Delete Enrollment Check",
			description: "check enrollment",
			seed: { type: "project", project: "ri.compass.main.folder.proj-demo" },
		},
	);
	const created = await createRes.json();

	const okRes = await call(
		"GET",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/enrollments/ri.control-panel.main.enrollment.fossantir`,
	);
	expect(okRes.status).toBe(200);
	const okData = await okRes.json();
	expect(okData.rid).toBe("ri.control-panel.main.enrollment.fossantir");
	expect(okData.organizationRids).toEqual(["ri.multipass..organization.0000"]);
	expect(okData.namespaceRids).toEqual(["ri.compass.main.folder.home"]);
	expect(okData.organizations["ri.multipass..organization.0000"].rid).toBe(
		"ri.multipass..organization.0000",
	);

	const missingRes = await call(
		"GET",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/enrollments/ri.control-panel.main.enrollment.unknown`,
	);
	expect(missingRes.status).toBe(404);

	const orgRes = await call(
		"GET",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/organizations/ri.multipass..organization.0000`,
	);
	expect(orgRes.status).toBe(200);
	const orgData = await orgRes.json();
	expect(orgData.rid).toBe("ri.multipass..organization.0000");
	expect(orgData.namespaceRids).toEqual(["ri.compass.main.folder.home"]);
	expect(orgData.numUsers).toBeGreaterThan(0);

	const previewRes = await call(
		"PUT",
		"/deletion-coordinator/api/deletion-contexts/preview",
		{ seed: { type: "project", project: "ri.compass.main.folder.proj-demo" } },
	);
	expect(previewRes.status).toBe(200);
	const previewData = await previewRes.json();
	expect(previewData.organizations).toEqual(["ri.multipass..organization.0000"]);
	expect(previewData.namespaces).toEqual(["ri.compass.main.folder.home"]);
	expect(
		previewData.resources.some(
			(item: { rid: string }) => item.rid === "ri.compass.main.folder.proj-demo",
		),
	).toBe(true);
});

test("POST /deletion-coordinator/api/deletion-contexts/{rid}/start removes the target project and descendants", async () => {
	const projectRid = `ri.compass.main.folder.test-project-${crypto.randomUUID()}`;
	const childRid = `ri.compass.main.folder.test-child-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push(
		{
			rid: projectRid,
			name: "Temp Project",
			type: "compass-project",
			parent: "ri.compass.main.folder.home",
			createdBy: "user-1",
			createdAt: now,
			updatedAt: now,
		},
		{
			rid: childRid,
			name: "Temp Child Folder",
			type: "compass-folder",
			parent: projectRid,
			createdBy: "user-1",
			createdAt: now,
			updatedAt: now,
		},
	);
	trashedRids.add(projectRid);

	const createRes = await call(
		"POST",
		"/deletion-coordinator/api/deletion-contexts",
		{
			name: "Delete Temp Project",
			description: "permanent removal",
			seed: { type: "project", project: projectRid },
		},
	);
	expect(createRes.status).toBe(200);
	const created = await createRes.json();

	expect(byRid(projectRid)).toBeDefined();
	expect(byRid(childRid)).toBeDefined();

	const startRes = await call(
		"POST",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/start`,
	);
	expect(startRes.status).toBe(200);
	const startBody = await startRes.json();
	expect(typeof startBody.time).toBe("string");
	expect(typeof startBody.user).toBe("string");

	expect(byRid(projectRid)).toBeUndefined();
	expect(byRid(childRid)).toBeUndefined();
	expect(trashedRids.has(projectRid)).toBe(false);
});

test("DeletionContextService lifecycle uses Conjure status strings, stage filtering, and transitions", async () => {
	const projectRid = `ri.compass.main.folder.lifecycle-project-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push({
		rid: projectRid,
		name: "Lifecycle Project",
		type: "compass-project",
		parent: "ri.compass.main.folder.home",
		createdBy: "user-1",
		createdAt: now,
		updatedAt: now,
	});

	const createRes = await call(
		"POST",
		"/deletion-coordinator/api/deletion-contexts",
		{
			name: "Delete Lifecycle Project",
			description: "testing statuses",
			seed: { type: "project", project: projectRid },
		},
	);
	expect(createRes.status).toBe(200);
	const created = await createRes.json();
	expect(created.status).toBe("WAITING_FOR_APPROVAL");
	expect(created.deletionContextRid).toBe(created.rid);
	expect(Array.isArray(created.transitions)).toBe(true);
	expect(created.transitions).toHaveLength(0);

	const activeListRes = await call(
		"GET",
		"/deletion-coordinator/api/deletion-contexts?status=WAITING_FOR_APPROVAL&type=PROJECT",
	);
	expect(activeListRes.status).toBe(200);
	const activeList = await activeListRes.json();
	expect(
		activeList.contexts.some(
			(item: { rid: string }) => item.rid === created.rid,
		),
	).toBe(true);

	const startRes = await call(
		"POST",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}/start`,
	);
	expect(startRes.status).toBe(200);

	const getRes = await call(
		"GET",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(created.rid)}`,
	);
	expect(getRes.status).toBe(200);
	const completed = await getRes.json();
	expect(completed.status).toBe("COMPLETE");
	expect(completed.transitions.map((t: { type: string }) => t.type)).toEqual([
		"approved",
		"started",
		"completed",
	]);

	const closedListRes = await call(
		"GET",
		"/deletion-coordinator/api/deletion-contexts?status=COMPLETE&status=REJECTED&type=PROJECT",
	);
	expect(closedListRes.status).toBe(200);
	const closedList = await closedListRes.json();
	expect(
		closedList.contexts.some(
			(item: { rid: string }) => item.rid === created.rid,
		),
	).toBe(true);

	const createOrgRes = await call(
		"POST",
		"/deletion-coordinator/api/deletion-contexts",
		{
			description: "reject org deletion",
			seed: {
				type: "organization",
				organization: "ri.multipass..organization.0000",
			},
		},
	);
	expect(createOrgRes.status).toBe(200);
	const orgCtx = await createOrgRes.json();
	expect(orgCtx.status).toBe("WAITING_FOR_APPROVAL");

	const rejectRes = await call(
		"POST",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(orgCtx.rid)}/reject`,
		{ reason: "not approved" },
	);
	expect(rejectRes.status).toBe(200);
	const rejectBody = await rejectRes.json();
	expect(rejectBody.reason).toBe("not approved");

	const rejectedGet = await call(
		"GET",
		`/deletion-coordinator/api/deletion-contexts/${encodeURIComponent(orgCtx.rid)}`,
	);
	const rejectedCtx = await rejectedGet.json();
	expect(rejectedCtx.status).toBe("REJECTED");
	expect(rejectedCtx.transitions).toHaveLength(1);
	expect(rejectedCtx.transitions[0].type).toBe("rejected");
	expect(rejectedCtx.transitions[0].rejected.reason).toBe("not approved");
});

test("deletion contexts persist to the kv store across restarts", async () => {
	const res = await call("POST", "/deletion-coordinator/api/deletion-contexts", {
		seed: {
			type: "compassNamespace",
			compassNamespace: "ri.compass.main.folder.home",
		},
	});
	const { rid } = await res.json();
	await call("POST", `/deletion-coordinator/api/deletion-contexts/${rid}/reject`, {
		reason: "kept",
	});
	const stored = await kvGet<{ rid: string; status: string }[]>(
		"deletion-coordinator",
		"contexts",
	);
	expect(stored?.find((context) => context.rid === rid)?.status).toBe(
		"REJECTED",
	);
});

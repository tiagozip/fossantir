import { currentUser } from "../lib/current-user";
import { call as dispatchAs, newUser } from "./sec-svc-21-helpers";
import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const routes = {
	create: "/resource-policy-manager/api/resource-queues",
	assign: "/resource-queues/create-and-assign-project",
	permitted: "/resource-queues/with-permissions",
	gate: "/resource-queues/longLivedComputeFeatureGate",
	scope: "/resource-queues/scope",
	v2: "/resource-queues/scope/v2",
	dynamicScope: "/resource-queues/scope/v2/dynamic",
	restricted: "/resource-queues/restricted",
	bulk: "/resource-queues/scopes/bulk",
	update: "/resource-queues/update",
};
const call = async (method: string, suffix: string, input: unknown = {}) => {
	const route = Object.values(routes).find((route) => route.endsWith(`/resource-queues${suffix}`));
	const path = route?.startsWith("/resource-policy-manager") ? route : `/resource-policy-manager/api${route ?? `/resource-queues${suffix}`}`;
	const url = new URL(path, "http://localhost");
	const init = method === "GET" ? { method } : { method, body: JSON.stringify(input) };
	const res = await dispatch(new Request(url, init), url, path);
	if (!res) throw new Error(`Unhandled ${method} ${path}`);
	return res;
};
const value = async (method: string, suffix: string, input?: unknown) => {
	const res = await call(method, suffix, input);
	expect(res.status).toBe(200);
	return res.json();
};

test("resource queues write, filter, update and delete persisted queues", async () => {
	await loadServices();
	const prefix = `ri.resource-policy-manager.main.resource-queue.${crypto.randomUUID()}`;
	const enrollment = `ri.test.enrollment.${crypto.randomUUID()}`;
	const second = `ri.test.enrollment.${crypto.randomUUID()}`;
	const scope = (rid: string) => ({ type: "ENROLLMENT", enrollmentRid: rid, billingEntity: { enrollment: { rid, name: "Local" } } });
	const firstQueue = await value("POST", "", { rid: prefix, displayName: "Builds", scope: scope(enrollment), restricted: true, dynamicComputeGroup: "large" });
	expect(firstQueue.displayName).toBe("Builds");
	expect((await call("POST", "", { rid: prefix, displayName: "Duplicate" })).status).toBe(409);
	expect((await value("GET", `/${prefix}`)).displayName).toBe("Builds");
	expect((await call("POST", "/create-and-assign-project", { projectRid: `ri.missing.${crypto.randomUUID()}`, resourceQueue: { displayName: "Invalid project" } })).status).toBe(404);
	const stored = await kvGet<Array<[string, { displayName: string }]>>("resource-policy-manager", "queues");
	expect(stored?.find(([rid]) => rid === prefix)?.[1].displayName).toBe("Builds");
	const project = resources.find((r) => r.type === "compass-project");
	if (!project) throw new Error("Missing seeded project");
	expect((await call("POST", "", { rid: `ri.resource-policy-manager.main.resource-queue.${project.rid}`, displayName: "Seed collision" })).status).toBe(409);
	for (const input of [null, [], "invalid"]) {
		expect((await call("POST", "", input)).status).toBe(400);
		expect((await call("POST", "/update", input)).status).toBe(400);
	}
	expect((await call("DELETE", "", null)).status).toBe(404);
	expect(await value("POST", "/scopes/bulk", null)).toEqual({ resourceQueuesByScope: {} });
	const created = await value("POST", "/create-and-assign-project", { projectRid: project.rid, resourceQueue: { displayName: "Project queue", scope: scope(second) } });
	expect(created.resourceQueue.resourceRid).toBe(project.rid);
	expect(created.resourceQueue.displayName).toBe("Project queue");
	const permitted = await value("POST", "/with-permissions", { displayName: "Third queue", scope: scope(second) });
	expect(permitted.permissions).toEqual(["VIEW", "EDIT", "EDIT_ASSIGNMENTS"]);
	const dynamic = await value("GET", `/resource-queues/dynamic/${prefix}`.slice("/resource-queues".length));
	expect(dynamic.dynamicComputeGroup).toBe("large");
	expect(dynamic.resourceQueue.rid).toBe(prefix);
	for (const route of [`/resource-queues/not-deleted/${prefix}`, `/resource-queues/with-permission/${prefix}`, `/resource-queues/with-permissions/${prefix}`]) {
		const suffix = route.slice("/resource-queues".length);
		const result = await value("GET", suffix);
		expect((result.resourceQueue ?? result).rid).toBe(prefix);
		expect((result.resourceQueue ?? result).displayName).toBe("Builds");
	}
	expect(await value("POST", "/longLivedComputeFeatureGate", { rid: prefix })).toBe(true);
	expect(await value("POST", "/longLivedComputeFeatureGate", prefix)).toBe(true);
	expect(await value("POST", "/longLivedComputeFeatureGate", null)).toBe(false);
	expect(await value("POST", "/longLivedComputeFeatureGate", { rid: created.resourceQueue.rid })).toBe(false);
	const input = { scope: { enrollmentRid: enrollment } };
	for (const path of ["/scope", "/scope/v2", "/scope/v2/dynamic", "/restricted"]) {
		const list = await value("POST", path, input);
		expect(list).toHaveLength(1);
		expect((list[0].resourceQueue ?? list[0]).rid).toBe(prefix);
	}
	const bulk = await value("POST", "/scopes/bulk", { scopes: [{ enrollmentRid: enrollment }, { enrollmentRid: second }] });
	expect(bulk.resourceQueuesByScope[enrollment]).toHaveLength(1);
	expect(bulk.resourceQueuesByScope[second]).toHaveLength(2);
	expect(bulk.resourceQueuesByScope[enrollment][0].resourceQueue.rid).toBe(prefix);
	expect(bulk.resourceQueuesByScope[second].map((entry: { resourceQueue: { rid: string } }) => entry.resourceQueue.rid).sort()).toEqual([created.resourceQueue.rid, permitted.resourceQueue.rid].sort());
	const changed = await value("POST", "/update", { rid: prefix, displayName: "Renamed", scope: scope(enrollment) });
	expect(changed.displayName).toBe("Renamed");
	expect(changed.createdAt).toBe(firstQueue.createdAt);
	const reassigned = await value("POST", "/update", { resourceQueue: { rid: prefix, scope: scope(second), restricted: false, dynamicComputeGroup: "" } });
	expect(reassigned.displayName).toBe("Renamed");
	expect(await value("POST", "/longLivedComputeFeatureGate", { resourceQueueRid: prefix })).toBe(false);
	for (const path of ["/scope", "/scope/v2", "/scope/v2/dynamic", "/restricted"]) {
		expect(await value("POST", path, input)).toEqual([]);
	}
	expect(await value("POST", "/restricted", { scope: { enrollmentRid: second } })).toEqual([]);
	const moved = await value("POST", "/scopes/bulk", { scopes: [{ enrollmentRid: enrollment }, { enrollmentRid: second }] });
	expect(moved.resourceQueuesByScope[enrollment]).toEqual([]);
	expect(moved.resourceQueuesByScope[second]).toHaveLength(3);
	expect((await value("GET", `/${prefix}`)).displayName).toBe("Renamed");
	expect((await value("POST", "/all")).some((queue: { rid: string }) => queue.rid === prefix)).toBe(true);
	expect((await value("DELETE", "", { rid: prefix })).deletedRid).toBe(prefix);
	expect((await value("POST", "/scope/v2", input))).toEqual([]);
	const deleted = await kvGet<Array<[string, { deleted?: boolean }]>>("resource-policy-manager", "queues");
	expect(deleted?.find(([rid]) => rid === prefix)?.[1].deleted).toBe(true);
	expect((await call("DELETE", "", { rid: prefix })).status).toBe(404);
	expect((await call("POST", "/update", { rid: prefix, displayName: "Resurrected" })).status).toBe(404);
	expect((await value("GET", `/${created.resourceQueue.rid}`)).displayName).toBe("Project queue");
	expect((await call("GET", `/${prefix}`)).status).toBe(404);
	for (const route of ["/not-deleted/", "/with-permission/", "/with-permissions/"]) {
		expect((await call("GET", route + prefix)).status).toBe(404);
	}
});

test("queues in an enrollment scope list the permissions and match the control panel enrollment", async () => {
	await loadServices();
	const queue = await value("POST", "", { displayName: "Assignable queue" });
	const { resourceManagementEnrollments } = await (await dispatchAs(currentUser(), "GET", "/resource-policy-manager/api/usage-accounts/enrollments")).json();
	const [enrollment] = resourceManagementEnrollments;
	const reader = await newUser("queue-reader");
	for (const enrollmentRid of [enrollment.rid, enrollment.controlPanelEnrollmentRid]) {
		const scope = { type: "enrollmentRid", enrollmentRid };
		const find = (list: { resourceQueue: { rid: string }; permissions: string[] }[]) => list.find((item) => item.resourceQueue.rid === queue.rid);
		expect(find(await value("POST", "/scope/v2", { scope }))?.permissions).toContain("EDIT_ASSIGNMENTS");
		const seen = await (await dispatchAs(reader, "POST", "/resource-policy-manager/api/resource-queues/scope/v2", { scope })).json();
		expect(find(seen)?.permissions).toEqual(["VIEW"]);
	}
	expect((await dispatchAs(reader, "DELETE", "/resource-policy-manager/api/resource-queues", { rid: queue.rid })).status).toBe(403);
	expect((await call("DELETE", "", { rid: queue.rid })).status).toBe(200);
});

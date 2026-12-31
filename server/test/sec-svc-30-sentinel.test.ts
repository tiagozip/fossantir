import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { flushObjectEdits } from "../lib/object-changes";
import { branches, files, type Resource, resources, schemas, transactions } from "../lib/store";
import { loadObjectRows } from "../services/object-set-service";
import { executeMonitorNow } from "../services/object-sentinel";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const aliceType = `sent-a-${suffix}`;
const bobType = `sent-b-${suffix}`;
const projectA = `ri.compass.main.folder.sent-a-${suffix}`;
const projectB = `ri.compass.main.folder.sent-b-${suffix}`;
const datasetA = `ri.foundry.main.dataset.${aliceType}`;
const datasetB = `ri.foundry.main.dataset.${bobType}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};

const seedType = (typeId: string, project: string, dataset: string, owner: string) => {
	const now = new Date().toISOString();
	resources.push({ rid: project, name: project.split(".").pop() as string, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner, createdAt: now, updatedAt: now });
	resources.push({ rid: dataset, name: typeId, type: "dataset", parent: project, createdBy: owner, createdAt: now, updatedAt: now });
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${typeId}`, datasetRid: dataset, parentBranchId: null, createdAt: now });
	const txn = `ri.foundry-catalog.main.transaction.${typeId}`;
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,owner\n1,original\n";
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: content.length, content });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: true }, { name: "owner", type: "STRING", nullable: true }] });
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `sent-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `sent-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`sent-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`sent-org-b-${suffix}`).rid, [b.id]);
	seedType(aliceType, projectA, datasetA, a.id);
	seedType(bobType, projectB, datasetB, b.id);
	state.roleGrants[projectA] = [{ role: "compass:manage", principal: { type: "USER", id: a.id } }];
	state.roleGrants[projectB] = [{ role: "compass:manage", principal: { type: "USER", id: b.id } }];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a monitor effect runs with its creator's rights, not the ambient caller's", async () => {
	const objectSet = { type: "base", base: { objectTypeId: aliceType } };
	const temp = await call(alice, "POST", "/object-set-service/api/objectSets/temporary", { objectSet });
	const { objectSetRid } = await temp.json();
	const created = await call(alice, "POST", "/object-sentinel/api/registry/v0/monitors", {
		name: "escalate",
		logic: { type: "event", event: { eventType: { type: "objectSetEvent", objectSetEvent: { versionedObjectSetRid: objectSetRid, eventType: "ALL_OBJECTS" } } } },
		metadata: {
			subscribers: [{
				subscriberType: { type: "user", user: { userId: alice.id } },
				triggerEffects: {
					escalate: {
						type: "action",
						action: {
							actionTypeRid: `ri.actions.main.action-type.modify-${bobType}`,
							actionInputs: {
								objectRid: { type: "objectReference", objectReference: { objectTypeId: bobType, objectPrimaryKey: { id: "1" } } },
								owner: { type: "staticValue", staticValue: { type: "string", string: "owned-by-alice" } },
							},
							executionMode: { type: "perBatchOfObjects", perBatchOfObjects: {} },
						},
					},
				},
			}],
		},
		publishOnCreate: true,
	});
	expect(created.status).toBe(200);
	const { locator } = await created.json();
	const event = await executeMonitorNow(locator.rid, "manual");
	expect(event).toBeDefined();
	for (let i = 0; i < 40; i++) {
		await flushObjectEdits();
		await Bun.sleep(50);
	}
	const bobObjectRid = `ri.phonograph2-objects.main.object.${bobType}.1`;
	const row = (await loadObjectRows([bobObjectRid])).get(bobObjectRid) as Record<string, string> | undefined;
	expect(row?.owner).not.toBe("owned-by-alice");
});

test("a monitor effect still writes objects its creator can write", async () => {
	const objectSet = { type: "base", base: { objectTypeId: aliceType } };
	const temp = await call(alice, "POST", "/object-set-service/api/objectSets/temporary", { objectSet });
	const { objectSetRid } = await temp.json();
	const created = await call(alice, "POST", "/object-sentinel/api/registry/v0/monitors", {
		name: "own",
		logic: { type: "event", event: { eventType: { type: "objectSetEvent", objectSetEvent: { versionedObjectSetRid: objectSetRid, eventType: "ALL_OBJECTS" } } } },
		metadata: {
			subscribers: [{
				subscriberType: { type: "user", user: { userId: alice.id } },
				triggerEffects: {
					touch: {
						type: "action",
						action: {
							actionTypeRid: `ri.actions.main.action-type.modify-${aliceType}`,
							actionInputs: {
								objectRid: { type: "objectReference", objectReference: { objectTypeId: aliceType, objectPrimaryKey: { id: "1" } } },
								owner: { type: "staticValue", staticValue: { type: "string", string: "touched" } },
							},
							executionMode: { type: "perBatchOfObjects", perBatchOfObjects: {} },
						},
					},
				},
			}],
		},
		publishOnCreate: true,
	});
	expect(created.status).toBe(200);
	const { locator } = await created.json();
	await executeMonitorNow(locator.rid, "manual");
	for (let i = 0; i < 40; i++) {
		await flushObjectEdits();
		await Bun.sleep(50);
	}
	const aliceObjectRid = `ri.phonograph2-objects.main.object.${aliceType}.1`;
	const row = (await loadObjectRows([aliceObjectRid])).get(aliceObjectRid) as Record<string, string> | undefined;
	expect(row?.owner).toBe("touched");
});

const monitorOf = async (user: CurrentUser, metadata: Record<string, unknown> = {}) => {
	const created = await call(user, "POST", "/object-sentinel/api/registry/v0/monitors", {
		name: `m-${suffix}`,
		logic: { type: "schedule", schedule: { cronExpression: "0 0 1 1 *" } },
		metadata,
	});
	expect(created.status).toBe(200);
	return (await created.json()).locator.rid as string;
};

test("a caller cannot pick the identity its monitor runs as", async () => {
	const rid = await monitorOf(bob, { owner: alice.id, ownerRid: alice.id, createdBy: alice.id });
	const { monitors } = await import("../services/object-sentinel");
	const stored = monitors.get(rid)?.versions.at(-1)?.metadata;
	expect(stored?.createdBy).toBe(bob.id);
	expect(stored?.owner).not.toBe(alice.id);
	await call(bob, "POST", `/object-sentinel/api/registry/v0/monitors/${rid}`, { metadata: { owner: alice.id, createdBy: alice.id } });
	const appended = monitors.get(rid)?.versions.at(-1)?.metadata;
	expect(appended?.createdBy).toBe(bob.id);
	expect(appended?.owner).not.toBe(alice.id);
});

test("another organization cannot read or change someone else's monitor", async () => {
	const rid = await monitorOf(alice);
	const { monitors } = await import("../services/object-sentinel");
	const status = (method: string, path: string, data?: unknown) => call(bob, method, `/object-sentinel/api${path}`, data).then((res) => res.status);
	expect([403, 404]).toContain(await status("POST", `/registry/v0/monitors/${rid}`, { name: "hijacked" }));
	expect(monitors.get(rid)?.versions.length).toBe(1);
	expect([403, 404]).toContain(await status("POST", `/registry/v0/monitors/${rid}/versions/1/publish`));
	expect(monitors.get(rid)?.published).toBeUndefined();
	expect([403, 404]).toContain(await status("POST", `/registry/v0/disable/${rid}`, { disable: true }));
	expect([403, 404]).toContain(await status("POST", `/registry/v0/take-ownership/${rid}`, {}));
	await call(bob, "POST", "/object-sentinel/api/registry/v0/bulk-take-ownership", { monitorRids: [rid] });
	expect(monitors.get(rid)?.versions.at(-1)?.metadata.owner).toBeUndefined();
	expect(monitors.get(rid)?.versions.at(-1)?.metadata.disabled).toBeUndefined();
	expect([403, 404]).toContain(await status("POST", `/executor/v0/monitors/${rid}/execute`));
	expect([403, 404]).toContain(await status("GET", `/registry/v0/monitors/${rid}/versions`));
	expect([403, 404]).toContain(await status("GET", `/registry/v0/monitors-getMonitorStatus/${rid}`));
	expect([403, 404]).toContain(await status("POST", `/registry/v0/monitors-muteOnBehalfOf/${rid}`, { userId: alice.id }));
	expect(monitors.get(rid)?.mutedBy.has(alice.id)).toBe(false);
	const listed = await call(bob, "PUT", "/object-sentinel/api/registry/v0/monitors-getMonitors", { monitorRids: [rid] });
	expect((await listed.json()).monitors).toEqual({});
	const searched = await call(bob, "PUT", "/object-sentinel/api/registry/v0/monitors-search", {});
	expect(((await searched.json()).monitors as { metadata: { rid: string } }[]).some((m) => m.metadata.rid === rid)).toBe(false);
	expect((await call(alice, "GET", `/object-sentinel/api/registry/v0/monitors/${rid}/versions`)).status).toBe(200);
	expect((await call(alice, "POST", `/object-sentinel/api/registry/v0/monitors/${rid}`, { name: "renamed" })).status).toBe(200);
});

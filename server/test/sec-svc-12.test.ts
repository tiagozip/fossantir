import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { editLog } from "../services/edits";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.sv12-a-${suffix}`;
const datasetA = `ri.foundry.main.dataset.sv12-a-${suffix}`;
const typeId = `sv12-a-${suffix}`;
const typeRid = `ri.ontology.main.object-type.${typeId}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

let alice: CurrentUser;
let bob: CurrentUser;
let carol: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const resource = (rid: string, type: Resource["type"], parent: string | null, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy, createdAt: now, updatedAt: now });
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const res = await userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 200 }));
	return { status: res.status, data: await res.json() };
};

const row = (user: string, key: string) => ({
	object: { objectTypeRid: typeRid, primaryKey: { id: key } },
	entry: { edit: { type: "create" as const, properties: { secret: key } }, attribution: { timestamp: "2026-01-01T00:00:00.000Z", user }, editsVersion: key },
});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `sv12-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `sv12-bob-${suffix}`, isAdmin: false });
	const c = await createUser({ username: `sv12-carol-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	carol = as(c);
	const orgA = createOrganization(`sv12-org-a-${suffix}`);
	const orgB = createOrganization(`sv12-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id, c.id]);
	setOrganizationMembers(orgB.rid, [b.id]);
	resource(projectA, "compass-project", "ri.compass.main.folder.0", a.id);
	resource(datasetA, "dataset", projectA, a.id);
	state.roleGrants[projectA] = [{ role: "compass:manage", principal: { type: "USER", id: a.id } }];
	await loadServices();
});

afterAll(() => {
	editLog.length = 0;
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

describe("edits history across users", () => {
	test("short object type ids do not bypass access on reads", async () => {
		editLog.length = 0;
		editLog.push(row(alice.id, "1"));
		const own = await call(alice, "POST", "/edits/api/edits-history/actions/getObjectTypeEdits", { objectTypeRid: typeId });
		expect(own.data.edits.length).toBe(1);
		for (const user of [bob, carol]) {
			const read = await call(user, "POST", "/edits/api/edits-history/actions/getObjectTypeEdits", { objectTypeRid: typeId });
			expect(read.data.edits ?? []).toEqual([]);
			const status = await call(user, "POST", "/edits/api/edits-history/actions/getEditsHistoryStatus", { objectTypeRid: typeId });
			expect(status.data.statuses?.[typeId]?.editCount ?? 0).toBe(0);
		}
	});

	test("an unscoped delete only touches edits the caller may write", async () => {
		editLog.length = 0;
		editLog.push(row(alice.id, "1"), row(alice.id, "2"));
		for (const user of [bob, carol]) {
			await call(user, "DELETE", "/edits/api/edits", {});
			await call(user, "POST", "/edits/api/edits-history/actions/deleteEditsHistoryObjectTypes", {});
			await call(user, "POST", "/edits/api/edits/deleteEditsHistoryEntries", {});
			await call(user, "POST", "/edits/api/edits/compact", {});
			await call(user, "DELETE", "/edits/api/edits", { objectTypeIds: [typeId] });
		}
		expect(editLog.length).toBe(2);
		const own = await call(alice, "DELETE", "/edits/api/edits", {});
		expect(own.data.deletedCount).toBe(2);
		expect(editLog.length).toBe(0);
	});
});

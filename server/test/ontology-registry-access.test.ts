import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { state } from "../lib/compass-state";
import type { CurrentUser } from "../lib/current-user";
import { mainOntologyRid } from "../lib/ontology-grants";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const base = "/ontology-metadata/api";
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const originalGrants = state.roleGrants[mainOntologyRid];
let owner: CurrentUser;
let editor: CurrentUser;
let reader: CurrentUser;
let mainEditor: CurrentUser;
let admin: CurrentUser;

const grant = (role: string, user: CurrentUser) => ({ role, principal: { type: "USER" as const, id: user.id } });
const enforce = (on: boolean) => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = on ? "1" : "0";
};

beforeAll(async () => {
	await loadServices();
	[owner, editor, reader, mainEditor] = await Promise.all(["onto-owner", "onto-editor", "onto-reader", "onto-main"].map((name) => newUser(name)));
	admin = await newUser("onto-admin", true);
});

afterAll(() => {
	if (originalGrants) state.roleGrants[mainOntologyRid] = originalGrants;
	else delete state.roleGrants[mainOntologyRid];
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const create = async (granted = true) => {
	const response = await call(admin, "POST", `${base}/ontology/v2/create`, { displayName: "Original" });
	const rid = (await response.json()).ontologyRid as string;
	if (granted) state.roleGrants[rid] = [grant("compass:manage", owner), grant("compass:edit", editor), grant("compass:view", reader)];
	else delete state.roleGrants[rid];
	return rid;
};
const rename = async (user: CurrentUser, rid: string, displayName: string) => (await call(user, "POST", `${base}/ontology/v2/update/${rid}`, { displayName })).status;
const remove = (user: CurrentUser, rid: string) => call(user, "POST", `${base}/ontology/v2/delete/${rid}`);
const record = async (rid: string) => (await kvGet<Record<string, { displayName: string }>>("ontology-registry", "records"))?.[rid];

test.each([true, false])("an ontology is changed only by people granted access to it, enforcing %p", async (enforcing) => {
	enforce(enforcing);
	const rid = await create();
	state.roleGrants[mainOntologyRid] = [grant("compass:edit", mainEditor), grant("compass:edit", reader)];
	for (const user of [mainEditor, reader]) {
		expect(await rename(user, rid, "Taken")).toBe(403);
		expect((await remove(user, rid)).status).toBe(403);
	}
	expect((await record(rid))?.displayName).toBe("Original");
	expect(await rename(editor, rid, "Edited")).toBe(200);
	expect((await remove(editor, rid)).status).toBe(403);
	expect((await record(rid))?.displayName).toBe("Edited");
	expect(await rename(owner, rid, "Owned")).toBe(200);
	expect(await rename(owner, mainOntologyRid, "Taken")).toBe(403);
	expect((await (await remove(owner, rid)).json()).deleted).toBe(true);
	expect(await record(rid)).toBeUndefined();
	const second = await create();
	expect(await rename(admin, second, "Admin")).toBe(200);
	expect((await (await remove(admin, second)).json()).deleted).toBe(true);
});

test("an ontology without recorded grants stays manageable by editors of the main ontology", async () => {
	enforce(true);
	const rid = await create(false);
	state.roleGrants[mainOntologyRid] = [grant("compass:edit", mainEditor), grant("compass:view", reader)];
	expect(await rename(reader, rid, "Taken")).toBe(403);
	expect((await remove(reader, rid)).status).toBe(403);
	expect(await rename(mainEditor, rid, "Legacy")).toBe(200);
	expect((await record(rid))?.displayName).toBe("Legacy");
	expect((await (await remove(mainEditor, rid)).json()).deleted).toBe(true);
});

test("a private ontology and its packages load only for people who can view it", async () => {
	enforce(true);
	const rid = await create();
	const legacy = await create(false);
	const packageRid = `ri.ontology.main.package.${crypto.randomUUID()}`;
	const owningResource = { type: "compassProject", compassProject: `ri.compass.main.project.${crypto.randomUUID()}` };
	await kvSet("ontology-packages", "registry", { ...(await kvGet<Record<string, unknown>>("ontology-packages", "registry")), [packageRid]: { packageRid, ontologyRid: rid, owningResource } });
	const packages = `${base}/ontology/packages`;
	const seen = async (user: CurrentUser) => ({
		one: (await call(user, "POST", `${base}/ontology/v2/load`, { ontologyRid: rid })).status,
		bulk: Object.keys((await (await call(user, "POST", `${base}/ontology/v2/load/bulk`, { ontologyRids: [mainOntologyRid, rid, legacy] })).json()).ontologies),
		all: Object.keys((await (await call(user, "POST", `${base}/ontology/v2/load/all`, {})).json()).ontologies).includes(rid),
		batch: Object.keys((await (await call(user, "POST", `${packages}/batchGetPackages`, { packageRids: [packageRid] })).json()).packages),
		listed: Object.keys((await (await call(user, "GET", `${packages}/${rid}/packages`)).json()).packages),
		owned: Object.keys((await (await call(user, "PUT", `${packages}/packagesForOwningResources`, { owningResources: [owningResource] })).json()).packages),
		entities: (await call(user, "GET", `${packages}/${packageRid}/entities`)).status,
	});
	const everything = { one: 200, bulk: [mainOntologyRid, rid, legacy], all: true, batch: [packageRid], listed: [packageRid], owned: [packageRid], entities: 200 };
	for (const user of [owner, reader, admin]) expect(await seen(user)).toEqual(everything);
	expect(await seen(mainEditor)).toEqual({ one: 404, bulk: [mainOntologyRid, legacy], all: false, batch: [], listed: [], owned: [], entities: 404 });
	for (const ontology of [rid, legacy]) await remove(admin, ontology);
});

test("an entity access request is read by its author, the entity's managers and admins", async () => {
	enforce(false);
	const objectTypeRid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	state.roleGrants[objectTypeRid] = [grant("compass:manage", owner)];
	const requests = `${base}/ontology/access-request`;
	const { rid } = await (await call(reader, "POST", `${requests}/request`, { entityRid: { type: "objectTypeRid", objectTypeRid }, title: "Need access" })).json();
	const read = async (user: CurrentUser) => [
		Object.keys((await (await call(user, "POST", `${requests}/loadAccessRequestDetails`, { accessRequestRids: [rid] })).json()).accessRequests),
		(await (await call(user, "POST", `${requests}/getAccessRequestsForOntologyEntity`, { objectTypeRids: [objectTypeRid] })).json()).objectTypeRids[objectTypeRid],
	];
	for (const user of [reader, owner, admin]) expect(await read(user)).toEqual([[rid], [rid]]);
	expect(await read(editor)).toEqual([[], []]);
	delete state.roleGrants[objectTypeRid];
});

test("other people's permissions on an entity are reported only to people who can view it", async () => {
	enforce(true);
	const rid = await create();
	const actionTypeRid = `ri.actions.main.action-type.${crypto.randomUUID()}`;
	state.roleGrants[actionTypeRid] = state.roleGrants[rid];
	const ask = async (user: CurrentUser, path: string, kind: string, entity: string) =>
		Object.keys((await (await call(user, "PUT", `${base}/permissions/${path}/users`, { [`${kind}Rids`]: [entity], userIds: [owner.id, mainEditor.id] })).json())[`${kind}Permissions`][entity]);
	for (const [path, kind, entity] of [["ontologies", "ontology", rid], ["actionTypes", "actionType", actionTypeRid]]) {
		for (const user of [owner, reader, admin]) expect(await ask(user, path, kind, entity)).toEqual([owner.id, mainEditor.id]);
		expect(await ask(mainEditor, path, kind, entity)).toEqual([mainEditor.id]);
	}
	delete state.roleGrants[actionTypeRid];
	await remove(admin, rid);
});

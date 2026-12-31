import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { createBackup } from "../services/backup";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.sbk-a-${suffix}`;
const typeName = `sbkType${suffix}`;
const objectTypeRid = `ri.ontology.main.object-type.${typeName}`;
let alice: CurrentUser;
let bob: CurrentUser;
let backupId = "";

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

beforeAll(async () => {
	await loadServices();
	alice = as(await createUser({ username: `sbk-alice-${suffix}`, isAdmin: false }));
	bob = as(await createUser({ username: `sbk-bob-${suffix}`, isAdmin: false }));
	setOrganizationMembers(createOrganization(`sbk-a-${suffix}`).rid, [alice.id]);
	setOrganizationMembers(createOrganization(`sbk-b-${suffix}`).rid, [bob.id]);
	const now = new Date().toISOString();
	resources.push({ rid: projectA, name: `sbk-a-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: alice.id, createdAt: now, updatedAt: now });
	resources.push({ rid: `ri.foundry.main.dataset.sbk-${suffix}`, name: typeName, type: "dataset", parent: projectA, createdBy: alice.id, createdAt: now, updatedAt: now });
	const backup = await createBackup({ objectTypeRid, primaryKey: { id: "k1" }, ontologyVersion: "master", expiration: new Date(Date.now() + 86400000).toISOString(), payload: { secret: "classified-row" } });
	backupId = backup.id;
});

test("backups of another organization's object types are neither readable, listable nor extendable", async () => {
	expect((await (await call(alice, "GET", `/ai-fde/api/backup/${backupId}`)).json()).payload.secret).toBe("classified-row");
	const read = await call(bob, "GET", `/ai-fde/api/backup/${backupId}`);
	expect(await read.text()).not.toContain("classified-row");
	expect(read.status).toBe(404);
	const listed = await call(bob, "POST", "/ai-fde/api/backup/backups", { pageSize: 100 });
	expect(await listed.text()).not.toContain("classified-row");
	const extended = await call(bob, "POST", "/ai-fde/api/backup/extend", { backupId, expiration: new Date(Date.now() + 90 * 86400000).toISOString() });
	expect(extended.status).toBe(404);
	const unchanged = await (await call(alice, "GET", `/ai-fde/api/backup/${backupId}`)).json();
	expect(Date.parse(unchanged.expiration)).toBeLessThan(Date.now() + 2 * 86400000);
});

import { afterAll, beforeAll, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

process.env.FOSSANTIR_VERTEX_DB = join(tmpdir(), `vertex-authz-${crypto.randomUUID()}.sqlite`);

const suffix = crypto.randomUUID().slice(0, 8);
const victimProject = `ri.compass.main.folder.vpa-v-${suffix}`;
const attackerProject = `ri.compass.main.folder.vpa-a-${suffix}`;
const objectRid = `ri.phonograph2-objects.main.object.flights.${suffix}`;
let victim: CurrentUser;
let attacker: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/opus-server/api/graph/v2${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
	return (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
};

const project = (rid: string, owner: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid, type: "compass-project" as Resource["type"], parent: "ri.compass.main.folder.0", createdBy: owner, createdAt: now, updatedAt: now });
	state.roleGrants[rid] = [{ role: "compass:manage", principal: { type: "USER", id: owner } }];
};

const graph = async (user: CurrentUser, parentFolderRid: string, name: string) => {
	const response = await call(user, "POST", "/graph", { name, parentFolderRid, subGraphs: { root: {} }, graphState: { rootGraph: "root" } });
	expect(response.status).toBe(200);
	return (await response.json()).graphRid as string;
};

beforeAll(async () => {
	await loadServices();
	victim = as(await createUser({ username: `vpa-victim-${suffix}`, isAdmin: false }));
	attacker = as(await createUser({ username: `vpa-attacker-${suffix}`, isAdmin: false }));
	project(victimProject, victim.id);
	project(attackerProject, attacker.id);
});

afterAll(() => {
	for (const rid of [victimProject, attackerProject]) {
		delete state.roleGrants[rid];
		const index = resources.findIndex((r) => r.rid === rid);
		if (index >= 0) resources.splice(index, 1);
	}
});

test("only users who can write the pointer's project can rename it or publish to it", async () => {
	const victimGraph = await graph(victim, victimProject, `victim-${suffix}`);
	const created = await call(victim, "POST", "/pointer", { graphRid: victimGraph, subject: { objectRid }, name: "official", projectRid: victimProject });
	expect(created.status).toBe(200);
	const pointerRid = (await created.json()).graphPointer.graphPointerRid as string;
	const evilGraph = await graph(attacker, attackerProject, `evil-${suffix}`);

	expect((await call(attacker, "PUT", `/pointer/${pointerRid}`, { name: "pwned" })).status).toBe(403);
	expect((await call(attacker, "POST", `/graph/${evilGraph}/publish`, { graphPointerRid: pointerRid, publishMessage: "pwned" })).status).toBe(403);
	expect((await call(attacker, "PUT", `/graph/${evilGraph}/revert`, { graphPointerRid: pointerRid })).status).toBe(403);

	const after = await (await call(victim, "GET", `/pointer/${pointerRid}`)).json();
	expect(after.name).toBe("official");
	expect(after.graphRid).toBe(victimGraph);

	expect((await call(victim, "PUT", `/pointer/${pointerRid}`, { name: "renamed" })).status).toBe(200);
	const hijack = await call(attacker, "POST", "/pointer", { graphRid: evilGraph, subject: { objectRid: `${objectRid}-2` }, name: "hijack", projectRid: victimProject });
	expect(hijack.status).toBeGreaterThanOrEqual(400);
});

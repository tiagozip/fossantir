import { afterAll, beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { state } from "../lib/compass-state";
import type { CurrentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.maven-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const group = `org.test.g${suffix}`;
let owner: CurrentUser;
let viewer: CurrentUser;
let stranger: CurrentUser;
let rid = "";

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	[owner, viewer, stranger] = await Promise.all(["maven-owner", "maven-viewer", "maven-stranger"].map((name) => newUser(name)));
	const at = new Date().toISOString();
	resources.push({ rid: project, name: project, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: at, updatedAt: at });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	const created = await call(owner, "POST", "/marketplace/api/marketplaces", { name: `maven-${suffix}`, parentRid: project, definition: { type: "local", local: {} } });
	rid = (await created.json()).marketplaceRid;
});

afterAll(async () => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	await pg`delete from marketplace_maven_groups where maven_group like ${`${group}%`}`;
});

test("only an editor of the store's project sets its maven group", async () => {
	const path = `/marketplace/api/marketplace-maven-group/${rid}/maven-group`;
	expect((await call(owner, "PUT", path, { mavenGroup: group })).status).toBe(204);
	for (const user of [viewer, stranger])
		expect((await call(user, "PUT", path, { mavenGroup: `${group}.taken` })).status).toBe(403);
	expect(await (await call(viewer, "GET", path)).json()).toEqual({ mavenGroup: group });
	expect((await call(stranger, "GET", path)).status).toBe(403);
	expect(await (await call(owner, "GET", path)).json()).toEqual({ mavenGroup: group });
});

test("a store outside any project takes a maven group only from an admin", async () => {
	const path = `/marketplace/api/marketplace-maven-group/loose-${suffix}/maven-group`;
	expect((await call(stranger, "PUT", path, { mavenGroup: `${group}.loose` })).status).toBe(403);
	expect((await call({ ...stranger, isAdmin: true }, "PUT", path, { mavenGroup: `${group}.loose` })).status).toBe(204);
});

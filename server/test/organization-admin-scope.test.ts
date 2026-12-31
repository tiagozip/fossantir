import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import type { CurrentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

let adminA: CurrentUser;
let adminB: CurrentUser;
let root: CurrentUser;
let orgA: string;
let orgB: string;

beforeAll(async () => {
	await loadServices();
	root = await newUser("scope-root", true);
	adminA = await newUser("scope-admin-a", true);
	adminB = await newUser("scope-admin-b", true);
	orgA = createOrganization(`scope-a-${crypto.randomUUID().slice(0, 8)}`).rid;
	orgB = createOrganization(`scope-b-${crypto.randomUUID().slice(0, 8)}`).rid;
	setOrganizationMembers(orgA, [adminA.id]);
	setOrganizationMembers(orgB, [adminB.id]);
});

const licenses = "/foundry-container-service/api/licenses";
const allowed = { accessLevel: { type: "allowedForOrg", allowedForOrg: {} } };

test("an organization administrator cannot see or change another organization's licenses", async () => {
	const { license } = await (await call(adminA, "POST", `${licenses}?organizationRid=${orgA}`, { name: "A seats" })).json();
	const path = `${licenses}/${license.rid}`;
	expect((await call(adminB, "GET", path)).status).toBe(404);
	expect((await call(adminB, "GET", `${path}/usage`)).status).toBe(404);
	expect((await call(adminB, "GET", `${licenses}?organizationRid=${orgA}`)).status).toBe(403);
	expect(await (await call(adminB, "GET", licenses)).text()).not.toContain(license.rid);
	expect((await call(adminB, "POST", `${licenses}?organizationRid=${orgA}`, { name: "Planted" })).status).toBe(403);
	expect((await call(adminB, "PUT", `${path}/access?organizationRid=${orgB}`, allowed)).status).toBe(404);
	expect((await call(adminB, "DELETE", path)).status).toBe(404);

	expect((await call(root, "PUT", `${path}/access?organizationRid=${orgB}`, allowed)).status).toBe(200);
	expect((await call(adminB, "GET", path)).status).toBe(200);
	expect((await call(adminB, "PUT", path, { name: "Renamed" })).status).toBe(403);
	expect((await call(adminB, "POST", `${path}/usage`, { rstudio: { users: ["x"] } })).status).toBe(403);
	expect((await call(adminB, "DELETE", path)).status).toBe(403);

	expect((await (await call(adminA, "PUT", path, { name: "A seats renamed" })).json()).name).toBe("A seats renamed");
	expect((await call(adminA, "DELETE", path)).status).toBe(204);
});

const jigsaw = "/jigsaw/api/org-config/organizations";

test("a homepage configuration only changes for the administrator's own organization", async () => {
	expect((await call(adminB, "PUT", `${jigsaw}/v2/${orgA}`, { v2SetupEnabled: true })).status).toBe(403);
	expect((await call(adminB, "PUT", `${jigsaw}/${orgA}`, { repositoryId: "ri.stemma.main.repository.other" })).status).toBe(403);
	expect((await call(adminA, "PUT", `${jigsaw}/v2/${orgA}`, { v2SetupEnabled: true })).status).toBe(200);
	expect((await (await call(adminA, "GET", `${jigsaw}/v2/${orgA}`)).json()).v2SetupStatus).toBe("ENABLED_THROUGH_CONTROL_PANEL");
});

test("initializing the homepage repository creates it in the chosen folder", async () => {
	const admin = root;
	const folder = resources.find((item) => item.type === "compass-project")?.rid;
	const repositoryName = `Homepage ${crypto.randomUUID().slice(0, 8)}`;
	const path = `${jigsaw}/v2/${orgA}/repository`;
	expect((await call(admin, "POST", path, { repositoryLocation: "ri.compass.main.folder.absent" })).status).toBe(404);
	expect((await call(admin, "POST", path, {})).status).toBe(400);
	expect(await (await call(admin, "GET", path)).json()).toEqual({});
	expect((await call(admin, "POST", path, { repositoryLocation: folder, repositoryName })).status).toBe(200);
	const { repositoryId } = await (await call(admin, "GET", path)).json();
	expect(resources.find((item) => item.rid === repositoryId)).toMatchObject({ name: repositoryName, type: "code-repository", parent: folder });
	expect((await call(admin, "POST", path, { repositoryLocation: folder, repositoryName })).status).toBe(409);
	expect((await call(admin, "POST", path, { repositoryLocation: folder })).status).toBe(200);
	const second = (await (await call(admin, "GET", path)).json()).repositoryId;
	expect(resources.find((item) => item.rid === second)?.name).toBe(`Jigsaw - ${orgA}`);
	for (const rid of [repositoryId, second]) resources.splice(resources.findIndex((item) => item.rid === rid), 1);
});

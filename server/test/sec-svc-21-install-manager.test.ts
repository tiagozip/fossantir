import { beforeAll, expect, test } from "bun:test";
import { kvSet } from "../db";
import { state } from "../lib/compass-state";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.sec21-im-${suffix}`;
const base = "/marketplace/api/install-manager";
let owner: Awaited<ReturnType<typeof newUser>>;
let outsider: Awaited<ReturnType<typeof newUser>>;
let installationRid = "";

beforeAll(async () => {
	await loadServices();
	await kvSet("install-manager", "installations", []);
	await kvSet("install-manager", "settings", {});
	const stamp = new Date().toISOString();
	resources.push({ rid: project, name: `p-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: "seed", createdAt: stamp, updatedAt: stamp });
	owner = await newUser("sec21-im-owner");
	outsider = await newUser("sec21-im-outsider");
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: owner.id } }];
	const created = await call(owner, "POST", `${base}/installations/create/block-set`, {
		namespaceRid: project,
		installationName: `secret-${suffix}`,
		apolloEntityId: `apollo-${suffix}`,
		blockSetVersionId: "v1",
	});
	expect(created.status).toBe(200);
	installationRid = (await created.json()).rid;
});

test("a user without access to the namespace cannot enumerate its installations", async () => {
	const everything = JSON.stringify(await (await call(outsider, "POST", `${base}/installations/list`, {})).json());
	expect(everything).not.toContain(`secret-${suffix}`);
	expect(everything).not.toContain(`apollo-${suffix}`);

	const batch = JSON.stringify(await (await call(outsider, "POST", `${base}/installations/installation-rid/batch-get`, { installationRids: [installationRid] })).json());
	expect(batch).not.toContain(`secret-${suffix}`);

	const byEntity = await call(outsider, "GET", `${base}/installations/entity-id/apollo-${suffix}`);
	expect(JSON.stringify(await byEntity.json())).not.toContain(`secret-${suffix}`);

	const entityList = JSON.stringify(await (await call(outsider, "POST", `${base}/installations/entity-id/apollo-${suffix}/list`, {})).json());
	expect(entityList).not.toContain(`secret-${suffix}`);

	const namespaces = JSON.stringify(await (await call(outsider, "POST", `${base}/managed-namespaces`, {})).json());
	expect(namespaces).not.toContain(`secret-${suffix}`);
});

test("the owner still sees the installation", async () => {
	const listed = JSON.stringify(await (await call(owner, "POST", `${base}/installations/list`, {})).json());
	expect(listed).toContain(`secret-${suffix}`);
	const byEntity = await call(owner, "GET", `${base}/installations/entity-id/apollo-${suffix}`);
	expect(byEntity.status).toBe(200);
});

test("a user without write access cannot delete or overwrite an installation", async () => {
	const del = await call(outsider, "DELETE", `${base}/namespaces/${project}/installations/secret-${suffix}`);
	expect(del.status).toBeGreaterThanOrEqual(403);
	const put = await call(outsider, "PUT", `${base}/installations/put/block-set`, { installationRid, namespaceRid: "ri.compass.main.folder.home", installationName: "pwned" });
	const after = JSON.stringify(await (await call(owner, "POST", `${base}/installations/list`, {})).json());
	expect(after).toContain(`secret-${suffix}`);
	expect(after).not.toContain("pwned");
	expect(put.status).toBeGreaterThanOrEqual(0);
});

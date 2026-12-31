import { beforeAll, expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import { files, resources, schemas, transactions } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.sec21-rec-${suffix}`;
const dataset = `ri.foundry.main.dataset.sec21-rec-${suffix}`;
let owner: Awaited<ReturnType<typeof newUser>>;
let viewer: Awaited<ReturnType<typeof newUser>>;
let outsider: Awaited<ReturnType<typeof newUser>>;
let admin: Awaited<ReturnType<typeof newUser>>;

beforeAll(async () => {
	await loadServices();
	const stamp = new Date().toISOString();
	resources.push({ rid: project, name: `p-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: "seed", createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: dataset, name: `d-${suffix}`, type: "dataset", parent: project, createdBy: "seed", createdAt: stamp, updatedAt: stamp });
	const txn = `ri.foundry-catalog.main.transaction.sec21-rec-${suffix}`;
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: stamp, closedAt: stamp });
	files.push({ path: "a.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: 10, content: "a\nsecret\n" });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "a", type: "STRING", nullable: true }] });
	owner = await newUser("sec21-rec-owner");
	viewer = await newUser("sec21-rec-viewer");
	outsider = await newUser("sec21-rec-outsider");
	admin = await newUser("sec21-rec-admin", true);
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

test("iceberg tables are only listed and changed by users who may access their dataset", async () => {
	const created = await call(owner, "POST", "/iceberg/api/tables", { name: `t-${suffix}`, datasetRid: dataset, parentRid: project });
	expect(created.status).toBe(200);
	const table = await created.json();

	const listed = async (user: typeof owner) => ((await (await call(user, "GET", "/iceberg/api/tables")).json()).values as { rid: string }[]).map((t) => t.rid);
	expect(await listed(owner)).toContain(table.rid);
	expect(await listed(outsider)).not.toContain(table.rid);

	expect((await call(outsider, "GET", `/iceberg/api/tables/${table.rid}`)).status).toBe(403);
	expect((await call(outsider, "GET", `/iceberg/api/tables/${table.rid}/metadata`)).status).toBe(403);
	expect((await call(outsider, "GET", `/tables/api/tables/${table.rid}/iceberg/metadata`)).status).toBe(403);
	expect((await call(outsider, "GET", `/iceberg/api/v1/namespaces/default/tables/t-${suffix}`)).status).toBe(404);
	expect((await call(outsider, "DELETE", `/iceberg/api/tables/${table.rid}`)).status).toBe(403);
	expect((await call(outsider, "POST", `/iceberg/api/tables/${table.rid}/refresh`)).status).toBe(403);
	expect((await call(viewer, "DELETE", `/iceberg/api/tables/${table.rid}`)).status).toBe(403);
	expect((await call(viewer, "PUT", `/iceberg/api/tables/${table.rid}`, { name: "renamed" })).status).toBe(403);
	expect((await call(outsider, "POST", `/tables/api/tables/${table.rid}/iceberg/branches`, { branchName: "evil" })).status).toBe(403);

	expect((await call(viewer, "GET", `/iceberg/api/tables/${table.rid}`)).status).toBe(200);
	expect((await call(viewer, "GET", `/iceberg/api/v1/namespaces/default/tables/t-${suffix}`)).status).toBe(200);
	expect((await call(owner, "GET", `/iceberg/api/tables/${table.rid}`)).status).toBe(200);
	expect((await call(admin, "DELETE", `/iceberg/api/tables/${table.rid}`)).status).toBe(204);
	expect((await call(owner, "GET", `/iceberg/api/tables/${table.rid}`)).status).toBe(404);
});

test("creating an iceberg table still needs write access on its dataset", async () => {
	expect((await call(viewer, "POST", "/iceberg/api/tables", { name: `v-${suffix}`, datasetRid: dataset })).status).toBe(403);
	expect((await call(outsider, "POST", "/iceberg/api/tables", { name: `o-${suffix}`, datasetRid: dataset })).status).toBe(403);
	const allowed = await call(owner, "POST", "/iceberg/api/tables", { name: `w-${suffix}`, datasetRid: dataset });
	expect(allowed.status).toBe(200);
	expect((await call(owner, "DELETE", `/iceberg/api/tables/${(await allowed.json()).rid}`)).status).toBe(204);
});

test("inbound listener targets belong to their creator", async () => {
	const base = "/inbound-message-listener/api/targets";
	const created = await call(owner, "POST", base, { name: "feed", datasetRid: dataset, parentRid: project });
	expect(created.status).toBe(200);
	const target = await created.json();

	const listed = async (user: typeof owner) => ((await (await call(user, "GET", base)).json()).values as { rid: string }[]).map((t) => t.rid);
	expect(await listed(owner)).toContain(target.rid);
	expect(await listed(outsider)).not.toContain(target.rid);
	expect((await call(outsider, "GET", `${base}/${target.rid}`)).status).toBe(404);
	expect((await call(outsider, "GET", `${base}/${target.rid}/deliveries`)).status).toBe(404);
	expect((await call(outsider, "PUT", `${base}/${target.rid}`, { datasetRid: "ri.foundry.main.dataset.elsewhere" })).status).toBe(404);
	expect((await call(outsider, "DELETE", `${base}/${target.rid}`)).status).toBe(404);

	expect((await call(owner, "GET", `${base}/${target.rid}`)).status).toBe(200);
	expect((await call(admin, "GET", `${base}/${target.rid}`)).status).toBe(200);
	expect((await call(owner, "DELETE", `${base}/${target.rid}`)).status).toBe(204);
});

test("a viewer cannot create a listener that appends to a dataset they cannot write", async () => {
	const denied = await call(viewer, "POST", "/inbound-message-listener/api/targets", { name: "plant", datasetRid: dataset });
	expect(denied.status).toBe(403);
	const allowed = await call(owner, "POST", "/inbound-message-listener/api/targets", { name: "ok", datasetRid: dataset });
	expect(allowed.status).toBe(200);
	const target = await allowed.json();
	expect((await call(owner, "PUT", `/inbound-message-listener/api/targets/${target.rid}`, { name: "renamed" })).status).toBe(200);
});

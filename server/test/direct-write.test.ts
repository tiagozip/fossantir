import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { fileRecords } from "../lib/dataset-records";
import { files, resources, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/objects-data-funnel/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: value === undefined ? undefined : JSON.stringify(value),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const body = async (method: string, path: string, value?: unknown) => {
	const response = await call(method, path, value);
	expect(response.status).toBe(200);
	return response.json();
};

test("DirectWriteService allocates sources, manages views and publishes object rows", async () => {
	const folder = resources.find((resource) => resource.type === "compass-folder");
	if (!folder) throw new Error("seed needs a folder");
	const name = `direct_ds_${crypto.randomUUID().slice(0, 8)}`;
	const datasetRid = createDatasetAt(`${folder.name}/${name}`);
	const properties = [{ name: "flight_id", type: "STRING", nullable: false }, { name: "value", type: "STRING", nullable: true }];
	commitCsv(datasetRid, "master", "SNAPSHOT", "flight_id,value\n", properties);
	const objectType = { rid: `ri.ontology.main.object-type.${name}`, datasetRid, primaryKey: "flight_id", properties };
	const primaryKey = objectType.primaryKey;
	const schema = { fieldSchemaList: objectType.properties, customMetadata: { format: "direct" } };

	const allocated = await body("POST", "/direct/write/allocate-direct-source-rid");
	expect(allocated.directSourceRid).toStartWith("ri.ontology.main.direct-source.");
	const batch = await body("POST", "/direct/write/batch-allocate-direct-source-rids", { count: 2 });
	expect(batch.directSourceRids).toHaveLength(2);
	expect(new Set([allocated.directSourceRid, ...batch.directSourceRids]).size).toBe(3);

	const created = await body("POST", `/direct/write/${folder.rid}/create-direct-source/${allocated.directSourceRid}`);
	expect(created.directSourceRid).toBe(allocated.directSourceRid);
	const automatic = await body("POST", `/direct/write/${folder.rid}/create-direct-source`);
	expect(automatic.directSourceRid).not.toBe(created.directSourceRid);
	const v2 = await body("POST", `/direct/write/${folder.rid}/create-direct-source-v2`, { name: "direct v2", schema });
	expect(v2.directSourceViewRid).toBeString();
	const preallocatedV2 = await body("POST", `/direct/write/${folder.rid}/create-direct-source-v2/${batch.directSourceRids[0]}`, { name: "direct preallocated v2", schema });
	expect(preallocatedV2.directSourceRid).toBe(batch.directSourceRids[0]);
	const persisted = await kvGet<Record<string, { folderRid?: string; views: Record<string, { schema?: unknown }> }>>("direct-write", "sources");
	for (const result of [created, automatic, v2, preallocatedV2]) {
		expect(persisted?.[result.directSourceRid].folderRid).toBe(folder.rid);
		expect(persisted?.[result.directSourceRid].views[result.directSourceViewRid]).toBeDefined();
		expect(resources.find((resource) => resource.rid === result.directSourceRid)?.parent).toBe(folder.rid);
	}
	expect(persisted?.[v2.directSourceRid].views[v2.directSourceViewRid].schema).toEqual(schema);
	expect(persisted?.[preallocatedV2.directSourceRid].views[preallocatedV2.directSourceViewRid].schema).toEqual(schema);
	expect(persisted?.[batch.directSourceRids[1]].folderRid).toBeUndefined();

	const view = await body("POST", `/direct/write/${created.directSourceRid}/create-direct-source-view`, { branch: "master", schema });
	expect(view.directSourceViewRid).not.toBe(created.directSourceViewRid);
	await body("PUT", `/direct/write/views/${created.directSourceViewRid}/schema`, schema);
	const declared = await body("GET", `/direct/write/${created.directSourceRid}/declared-schema`);
	expect(declared.fieldSchemaList.map((field: { name: string }) => field.name)).toContain(primaryKey);
	const changedSchema = { fieldSchemaList: [...objectType.properties], customMetadata: { changed: true } };
	expect(await body("PUT", `/direct/write/views/${view.directSourceViewRid}/schema`, changedSchema)).toEqual(changedSchema);
	expect((await body("GET", `/direct/write/${created.directSourceRid}/schema`)).customMetadata.format).toBe("direct");

	const first = { [primaryKey]: "direct-1", value: "alpha" };
	const written = await body("POST", `/direct/write/${objectType.rid}/${created.directSourceRid}`, { rows: [first] });
	expect(written).toMatchObject({ objectsWritten: 1, totalObjects: 1 });
	expect(fileRecords(objectType.datasetRid).find((row) => row[primaryKey] === "direct-1")).toBeDefined();
	const second = { [primaryKey]: "direct-2", value: "beta" };
	const staged = await body("POST", `/direct/write/${objectType.rid}/${created.directSourceRid}/${view.directSourceViewRid}`, { rows: [second] });
	expect(staged.totalObjects).toBe(1);
	expect(fileRecords(objectType.datasetRid)).toEqual([first]);
	const beforePromotion = await body("GET", `/direct/write/${objectType.rid}/get-direct-source-views`);
	expect(beforePromotion.activeDirectSourceView.directSourceViews[created.directSourceRid]).toBe(created.directSourceViewRid);
	expect(beforePromotion.replacementDirectSourceView.directSourceViews[created.directSourceRid]).toBe(view.directSourceViewRid);
	await body("POST", `/direct/write/${created.directSourceRid}/${view.directSourceViewRid}/promote`, {});
	expect((await body("GET", `/direct/write/${created.directSourceRid}/schema`)).customMetadata.changed).toBe(true);
	expect(fileRecords(objectType.datasetRid).find((row) => row[primaryKey] === "direct-2")).toMatchObject({ value: "beta" });
	expect(fileRecords(objectType.datasetRid).find((row) => row[primaryKey] === "direct-1")).toBeUndefined();

	const views = await body("GET", `/direct/write/${objectType.rid}/get-direct-source-views`);
	expect(views.activeDirectSourceView.directSourceViews[created.directSourceRid]).toBe(view.directSourceViewRid);
	const copied = await body("POST", `/direct/write/${created.directSourceRid}/create-direct-source-view`, { branch: "preview", copyFromViewRid: view.directSourceViewRid });
	const preview = await body("GET", `/direct/write/${objectType.rid}/get-direct-source-views?branch=preview`);
	expect(preview.activeDirectSourceView.directSourceViews).toEqual({});
	expect(preview.replacementDirectSourceView.directSourceViews).toEqual({ [created.directSourceRid]: copied.directSourceViewRid });
	const copiedState = await kvGet<Record<string, { views: Record<string, { rows: unknown[]; schema: unknown }> }>>("direct-write", "sources");
	expect(copiedState?.[created.directSourceRid].views[copied.directSourceViewRid]).toMatchObject({ rows: [second], schema: changedSchema });
	const mappings = await body("POST", "/direct/write/bulk-get-object-types", { directSourceRids: [created.directSourceRid, automatic.directSourceRid] });
	expect(mappings.resolvedDirectSources[created.directSourceRid][0].objectTypeRid).toBe(objectType.rid);
	expect(mappings.resolvedDirectSources[automatic.directSourceRid]).toEqual([]);
	const state = await kvGet<Record<string, unknown>>("direct-write", "sources");
	expect(Object.keys(state ?? {})).toContain(created.directSourceRid);

	expect((await call("POST", "/direct/write/batch-allocate-direct-source-rids", { count: 0 })).status).toBe(400);
	expect((await call("POST", `/direct/write/${folder.rid}/create-direct-source/${allocated.directSourceRid}`)).status).toBe(409);
	expect((await call("POST", `/direct/write/${folder.rid}/create-direct-source/ri.ontology.main.direct-source.unallocated`)).status).toBe(404);
	expect((await call("PUT", `/direct/write/views/${view.directSourceViewRid}/schema`, { fieldSchemaList: [{ name: "a", type: "STRING" }, { name: "a", type: "STRING" }] })).status).toBe(400);
	expect((await call("POST", `/direct/write/${objectType.rid}/${created.directSourceRid}`, { rows: [{ [primaryKey]: "dup" }, { [primaryKey]: "dup" }] })).status).toBe(400);
	const updated = { [primaryKey]: "direct-2", value: "updated" };
	const upserted = await body("POST", `/direct/write/${objectType.rid}/${created.directSourceRid}`, { rows: [updated] });
	expect(upserted).toMatchObject({ objectsWritten: 1, totalObjects: 1 });
	expect(fileRecords(objectType.datasetRid)).toEqual([updated]);
	const afterUpsert = await kvGet<Record<string, { views: Record<string, { rows: unknown[]; schema: unknown }> }>>("direct-write", "sources");
	expect(afterUpsert?.[created.directSourceRid].views[view.directSourceViewRid]).toMatchObject({ rows: [updated], schema: changedSchema });
	expect(afterUpsert?.[created.directSourceRid].views[copied.directSourceViewRid]).toMatchObject({ rows: [second], schema: changedSchema });
	const stagedDelete = await body("POST", `/direct/write/${objectType.rid}/${created.directSourceRid}/${copied.directSourceViewRid}`, { rows: [], deletedPrimaryKeys: ["direct-2"] });
	expect(stagedDelete).toMatchObject({ objectsDeleted: 1, totalObjects: 0 });
	expect(fileRecords(objectType.datasetRid)).toEqual([updated]);
	const deleted = await body("POST", `/direct/write/${objectType.rid}/${created.directSourceRid}`, { rows: [], deletedPrimaryKeys: ["direct-2"] });
	expect(deleted).toMatchObject({ objectsDeleted: 1, totalObjects: 0 });
	expect(fileRecords(objectType.datasetRid).find((row) => row[primaryKey] === "direct-2")).toBeUndefined();
});

test("a view replaces rows on its own branch and leaves the other branches alone", async () => {
	const folder = resources.find((resource) => resource.type === "compass-folder");
	if (!folder) throw new Error("seed needs a folder");
	const name = `direct_branch_${crypto.randomUUID().slice(0, 8)}`;
	const datasetRid = createDatasetAt(`${folder.name}/${name}`);
	const fields = [{ name: "id", type: "STRING", nullable: false }, { name: "value", type: "STRING", nullable: true }];
	commitCsv(datasetRid, "master", "SNAPSHOT", "id,value\n1,master\n", fields);
	commitCsv(datasetRid, "develop", "SNAPSHOT", "id,value\n1,develop\n", fields);
	const contentOn = (branch: string) =>
		files.filter((file) => file.datasetRid === datasetRid && transactions.find((item) => item.rid === file.transactionRid)?.branchId === branch).map((file) => file.content.trim());
	const objectType = `ri.ontology.main.object-type.${name}`;
	const schema = { fieldSchemaList: fields };
	const onMaster = await body("POST", `/direct/write/${folder.rid}/create-direct-source-v2`, { name: "on master", schema });
	await body("POST", `/direct/write/${objectType}/${onMaster.directSourceRid}`, { rows: [{ id: "2", value: "written" }] });
	expect(contentOn("master")).toEqual(["id,value\n2,written"]);
	expect(contentOn("develop")).toEqual(["id,value\n1,develop"]);
	const onDevelop = await body("POST", `/direct/write/${folder.rid}/create-direct-source-v2`, { name: "on develop", branch: "develop", schema });
	await body("POST", `/direct/write/${objectType}/${onDevelop.directSourceRid}`, { rows: [{ id: "3", value: "branch" }] });
	expect(contentOn("master")).toEqual(["id,value\n2,written"]);
	expect(contentOn("develop")).toEqual(["id,value\n3,branch"]);
});

test("a refused promotion publishes nothing", async () => {
	const user = await createUser({ username: `direct-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	const stamp = new Date().toISOString();
	const folderOf = (name: string, createdBy: string) => {
		const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
		resources.push({ rid, name: `${name}-${rid.slice(-8)}`, type: "compass-project", parent: null, createdBy, createdAt: stamp, updatedAt: stamp });
		return rid;
	};
	const fields = [{ name: "id", type: "STRING", nullable: false }];
	const datasetIn = (parent: string, createdBy: string) => {
		const name = `direct_promote_${crypto.randomUUID().slice(0, 8)}`;
		const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
		resources.push({ rid, name, type: "dataset", parent, createdBy, createdAt: stamp, updatedAt: stamp });
		commitCsv(rid, "master", "SNAPSHOT", "id\n", fields);
		return { rid, objectType: `ri.ontology.main.object-type.${name}` };
	};
	const own = folderOf("own", user.id);
	const mine = datasetIn(own, user.id);
	const foreign = datasetIn(folderOf("foreign", "someone-else"), "someone-else");
	const source = await body("POST", `/direct/write/${own}/create-direct-source-v2`, { name: "shared", schema: { fieldSchemaList: fields } });
	resources.find((item) => item.rid === source.directSourceRid)!.createdBy = user.id;
	for (const { objectType } of [mine, foreign]) await body("POST", `/direct/write/${objectType}/${source.directSourceRid}`, { rows: [{ id: "1" }] });
	const view = await body("POST", `/direct/write/${source.directSourceRid}/create-direct-source-view`, {});
	const before = fileRecords(mine.rid);
	expect(before).toEqual([{ id: "1" }]);
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		const refused = await userContext.run({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false }, () => call("POST", `/direct/write/${source.directSourceRid}/${view.directSourceViewRid}/promote`, {}));
		expect(refused.status).toBe(403);
		expect(JSON.stringify(await refused.json())).toContain(foreign.rid);
	} finally {
		delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	}
	expect(fileRecords(mine.rid)).toEqual(before);
});

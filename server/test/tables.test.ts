import { expect, test } from "bun:test";
import { pg } from "../db";
import {
	branches,
	files,
	flush,
	now,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();

const prefix = "/tables/api";
const datasetRid = "ri.foundry.main.dataset.tables_test";
const tableRid = "ri.tables.main.table.tables_test";
const missingTableRid = "ri.tables.main.table.tables_missing";

const stamp = now();
resources.push({
	rid: datasetRid,
	name: "tables_test",
	type: "dataset",
	parent: null,
	createdBy: "test",
	createdAt: stamp,
	updatedAt: stamp,
});
branches.push(
	{
		id: "master",
		rid: "ri.foundry-catalog.main.branch.tables_test-master",
		datasetRid,
		parentBranchId: null,
		createdAt: stamp,
	},
	{
		id: "dev",
		rid: "ri.foundry-catalog.main.branch.tables_test-dev",
		datasetRid,
		parentBranchId: "master",
		createdAt: stamp,
	},
);
schemas.push(
	{
		datasetRid,
		branchId: "master",
		fields: [
			{ name: "id", type: "STRING", nullable: false },
			{ name: "amount", type: "DOUBLE", nullable: true },
		],
	},
	{
		datasetRid,
		branchId: "dev",
		fields: [
			{ name: "id", type: "STRING", nullable: false },
			{ name: "label", type: "STRING", nullable: true },
		],
	},
);
transactions.push(
	{
		rid: "ri.foundry-catalog.main.transaction.tables_test-001",
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	},
	{
		rid: "ri.foundry-catalog.main.transaction.tables_test-dev-001",
		datasetRid,
		branchId: "dev",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	},
);
files.push({
	path: "data.csv",
	datasetRid,
	transactionRid: "ri.foundry-catalog.main.transaction.tables_test-001",
	sizeBytes: 23,
	content: "id,amount\na,1\nb,\nc,3\n",
});

files.push({
	path: "data.csv",
	datasetRid,
	transactionRid: "ri.foundry-catalog.main.transaction.tables_test-dev-001",
	sizeBytes: 13,
	content: "id,label\na,x\n",
});

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path.startsWith(prefix) ? path : `${prefix}${path}`}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	return dispatch(req, url, url.pathname);
};

const handled = async (method: string, path: string, body?: unknown) => {
	const response = await call(method, path, body);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("tables expose committed branch versions without timestamps", async () => {
	const tableResponse = await handled("POST", "/tables/batch", [tableRid]);
	const { tables } = await tableResponse.json();
	expect(tables[tableRid].upstream).toEqual({ type: "foundry", foundry: {} });
	expect(tables[tableRid].branchId).toBe("master");

	const schemaResponse = await handled("GET", `/tables/${tableRid}/schema`);
	const schema = await schemaResponse.json();
	expect(schema.branchId).toBe("master");

	const versionsResponse = await handled("GET", `/tables/${tableRid}/versions`);
	const { versions } = await versionsResponse.json();
	expect(versions).toHaveLength(2);
	expect(versions[1]).toEqual({
		type: "foundry",
		foundry: {
			transactionRid: "ri.foundry-catalog.main.transaction.tables_test-001",
			branchId: "master",
		},
	});
	expect(versions[1].foundry.timestamp).toBeUndefined();
	expect(versions[0].foundry.branchId).toBe("dev");
	for (const route of [`/tables/${tableRid}/versions`, `/tables/v2/${tableRid}/versions`]) {
		const first = await (await handled("GET", `${route}?limit=1`)).json();
		expect(first.versions).toHaveLength(1);
		expect(first.nextPageToken).toBe("1");
		const second = await (await handled("GET", `${route}?limit=1&pageToken=${first.nextPageToken}`)).json();
		expect(second.versions).toEqual([versions[1]]);
		expect(second.nextPageToken).toBeNull();
	}
});

test("unknown table rids return operation-specific not found errors", async () => {
	for (const [method, route, request] of [
		["GET", `/tables/${missingTableRid}/schema`],
		["PUT", `/tables/${missingTableRid}/schema`, {}],
		["POST", `/tables/${missingTableRid}/schema`, {}],
		["GET", `/tables/${missingTableRid}/versions`],
		["GET", `/tables/v2/${missingTableRid}/versions`],
	]) {
		const response = await handled(method, route, request);
		expect(response.status).toBe(404);
		expect((await response.json()).parameters.tableRid).toBe(missingTableRid);
	}
});

test("register, connection, schema write and branch write endpoints are handled", async () => {
	const registeredTableRid = "ri.tables.main.table.tables_registered";
	const registeredDatasetRid = "ri.foundry.main.dataset.tables_registered";
	const registerResponse = await handled("POST", "/tables/api/tables", {
		tableRid: registeredTableRid,
		name: "registered table",
		fieldSchemaList: [{ name: "code", type: "STRING", nullable: false }],
	});
	const registered = await registerResponse.json();
	expect(registered.rid).toBe(registeredTableRid);
	expect(registered.datasetRid).toBe(registeredDatasetRid);
	expect(registered.branchId).toBe("master");

	await flush();
	const [storedDataset] = await pg`select name from resources where rid = ${registeredDatasetRid}`;
	expect(storedDataset?.name).toBe("registered table");
	const [storedBranch] = await pg`select id from branches where dataset_rid = ${registeredDatasetRid} and id = 'master'`;
	expect(storedBranch?.id).toBe("master");

	const connectionResponse = await handled(
		"PUT",
		`/tables/${registeredTableRid}/connection`,
		{},
	);
	expect(await connectionResponse.json()).toEqual({
		type: "foundry",
		foundry: { datasetRid: registeredDatasetRid, branchId: "master" },
	});
	for (const [method, route] of [
		["POST", `/tables/${registeredTableRid}/connection`],
		["PUT", `/tables/v2/${registeredTableRid}/connection`],
		["PUT", `/tables/v3/${registeredTableRid}/connection`],
	]) {
		expect(await (await handled(method, route, { branches: ["master"] })).json()).toEqual({ type: "foundry", foundry: { datasetRid: registeredDatasetRid, branchId: "master" } });
	}

	const writeResponse = await handled("PUT", `/tables/${registeredTableRid}/schema`, {
		fieldSchemaList: [
			{ name: "code", type: "STRING", nullable: false },
			{ name: "score", type: "DOUBLE", nullable: true },
		],
	});
	const written = await writeResponse.json();
	expect(
		written.fieldSchemaList.map((field: { name: string }) => field.name),
	).toEqual(["code", "score"]);
	await flush();
	const [storedSchema] = await pg`select fields from dataset_schemas where dataset_rid = ${registeredDatasetRid} and branch_id = 'master'`;
	expect(storedSchema?.fields).toEqual([
		{ name: "code", type: "STRING", nullable: false },
		{ name: "score", type: "DOUBLE", nullable: true },
	]);
	const persistedSchema = await (
		await handled("POST", `/tables/${registeredTableRid}/schema`, {
			branches: ["master"],
		})
	).json();
	expect(
		persistedSchema.fieldSchemaList.map((field: { name: string }) => field.name),
	).toEqual(["code", "score"]);

	branches.push({
		id: "dev",
		rid: "ri.foundry-catalog.main.branch.tables_registered-dev",
		datasetRid: registeredDatasetRid,
		parentBranchId: "master",
		createdAt: stamp,
	});
	const branchResponse = await handled("POST", `/tables/${registeredTableRid}/branches`, {
		branches: ["master", "dev"],
	});
	expect(await branchResponse.json()).toEqual({
		branches: {
			master: { branchId: "master" },
			dev: { branchId: "dev" },
		},
	});
});

test("version and schema resolution use requested branches and batch request maps", async () => {
	const resolved = await handled("POST", `/tables/${tableRid}/versions`, { branches: ["master"] });
	const version = await resolved.json();
	expect(version.version.foundry.transactionRid).toBe("ri.foundry-catalog.main.transaction.tables_test-001");
	expect(await (await handled("POST", `/tables/v2/${tableRid}/versions`, { branches: ["master"] })).json()).toEqual(version);
	expect((await (await handled("POST", `/tables/v2/${tableRid}/versions`, { branches: ["dev"] })).json()).version.foundry.transactionRid).toBe("ri.foundry-catalog.main.transaction.tables_test-dev-001");
	expect((await (await handled("GET", `/tables/v2/${tableRid}/versions?limit=1`)).json()).versions[0].foundry.branchId).toBe("dev");

	const batchVersion = await (await handled("POST", "/tables/batch/version", { requests: { [tableRid]: { branches: ["master"] }, [missingTableRid]: { branches: ["master"] } } })).json();
	expect(batchVersion.versions[tableRid].version.foundry.branchId).toBe("master");
	expect(batchVersion.versions[missingTableRid]).toBeUndefined();

	const batchSchema = await (await handled("POST", "/tables/batch/schema", { requests: { [tableRid]: { branches: ["master"] }, [missingTableRid]: { branches: ["master"] } } })).json();
	expect(batchSchema.schemas[tableRid].fieldSchemaList[0].name).toBe("id");
	expect(batchSchema.schemas[missingTableRid]).toBeUndefined();
	expect((await (await handled("POST", `/tables/${tableRid}/schema`, { branches: ["master"] })).json()).fieldSchemaList[0].name).toBe("id");
	expect((await (await handled("POST", `/tables/${tableRid}/schema`, { branches: ["dev"] })).json()).fieldSchemaList[1].name).toBe("label");
	expect((await (await handled("POST", `/tables/${tableRid}/connection`, { branches: ["dev"] })).json()).foundry.branchId).toBe("dev");
	for (const route of [
		`/tables/${tableRid}/connection`,
		`/tables/v2/${tableRid}/connection`,
		`/tables/v3/${tableRid}/connection`,
	]) {
		expect(await (await handled("PUT", route, { branches: ["missing", "dev", "master"] })).json()).toEqual({ type: "foundry", foundry: { datasetRid, branchId: "dev" } });
		expect(await (await handled("PUT", route, { branches: ["missing"] })).json()).toBeNull();
	}
	expect((await (await handled("POST", `/tables/${tableRid}/versions`, { branches: ["missing", "dev"] })).json()).version.foundry.branchId).toBe("dev");
	expect(await (await handled("POST", `/tables/${tableRid}/schema`, { branches: ["missing"] })).json()).toBeNull();
	expect((await handled("POST", "/tables", { tableRid: "not-a-rid" })).status).toBe(400);
	const resolvedBranches = await handled("POST", `/tables/${tableRid}/branches`, {
		branches: ["master", "dev", "missing"],
	});
	expect(await resolvedBranches.json()).toEqual({
		branches: {
			master: { branchId: "master" },
			dev: { branchId: "dev" },
		},
	});
});

test("capabilities and summary statistics compute from local data", async () => {
	const capabilitiesResponse = await handled(
		"GET",
		`/tables/${tableRid}/capabilities?capabilities=VERSIONING&capabilities=SECURITY`,
	);
	const capabilities = await capabilitiesResponse.json();
	expect(await (await handled("GET", `/tables/${tableRid}/capabilities?capabilities=VERSIONING`)).json()).toEqual({ versioning: { type: "discretePointsInTime", discretePointsInTime: {} } });
	expect(capabilities).toEqual({
		versioning: {
			type: "discretePointsInTime",
			discretePointsInTime: {},
		},
		security: { supported: false },
	});

	const batchResponse = await handled("POST", "/tables/batch/capabilities", [
		tableRid,
		missingTableRid,
	]);
	const batch = await batchResponse.json();
	expect(Object.keys(batch)).toEqual([tableRid]);
	expect(batch[tableRid].versioning.type).toBe("discretePointsInTime");

	const summaryResponse = await handled(
		"PUT",
		`/tables/${tableRid}/statistics/summary`,
		{},
	);
	const summary = await summaryResponse.json();
	expect(summary.rowCount).toBe(3);
	expect(summary.columns.id.distinctCount).toBe(3);
	expect(summary.columns.amount).toMatchObject({
		count: 2,
		nullCount: 1,
		min: 1,
		max: 3,
		mean: 2,
	});
	expect((await (await handled("POST", `/tables/${tableRid}/statistics/summary`, {})).json()).rowCount).toBe(3);
	for (const method of ["POST", "PUT"]) {
		const dev = await (await handled(method, `/tables/${tableRid}/statistics/summary`, { branches: ["dev"] })).json();
		expect(dev.rowCount).toBe(1);
		expect(dev.columns.label).toMatchObject({ count: 1, distinctCount: 1 });
		expect(dev.columns.label.min).toBeUndefined();
	}
	for (const route of [
		`/tables/${tableRid}/connection`,
		`/tables/v2/${tableRid}/connection`,
		`/tables/v3/${tableRid}/connection`,
	]) {
		expect((await (await handled("PUT", route, { branches: ["dev"] })).json()).foundry.branchId).toBe("dev");
	}
	const appendRid = "ri.foundry-catalog.main.transaction.tables_test-append";
	transactions.push({ rid: appendRid, datasetRid, branchId: "master", status: "COMMITTED", type: "APPEND", startedAt: stamp, closedAt: stamp });
	files.push({ path: "append.csv", datasetRid, transactionRid: appendRid, sizeBytes: 14, content: "id,amount\nd,8\n" });
	for (const method of ["POST", "PUT"]) {
		const appended = await (await handled(method, `/tables/${tableRid}/statistics/summary`, {})).json();
		expect(appended.rowCount).toBe(4);
		expect(appended.columns.amount).toMatchObject({ count: 3, nullCount: 1, min: 1, max: 8, mean: 4 });
	}
});

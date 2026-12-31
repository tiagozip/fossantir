import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { recordsNow } from "../lib/dataset-records";
import { files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const suffix = crypto.randomUUID().slice(0, 8);
const typeId = `mi-tickets-${suffix}`;
const datasetRid = `ri.foundry.main.dataset.${typeId}`;
const intruderFolder = `ri.compass.main.folder.mi-x-${suffix}`;
const ownerFolder = `ri.compass.main.folder.mi-o-${suffix}`;
let owner: CurrentUser;
let intruder: CurrentUser;

const as = (user: { id: string; username: string }): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin: false,
});

const call = (user: CurrentUser, method: string, suffix: string, value?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost/machinery/api${suffix}`);
		const request = new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: JSON.stringify(value ?? {}),
		});
		const response = await dispatch(request, url, url.pathname);
		if (!response) throw new Error(`unhandled ${suffix}`);
		return response;
	});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = as(await createUser({ username: `mi-owner-${suffix}`, isAdmin: false }));
	intruder = as(await createUser({ username: `mi-intruder-${suffix}`, isAdmin: false }));
	const stamp = new Date().toISOString();
	resources.push(
		{ rid: intruderFolder, name: `mi-x-${suffix}`, type: "compass-folder", parent: null, createdBy: intruder.id, createdAt: stamp, updatedAt: stamp },
		{ rid: ownerFolder, name: `mi-o-${suffix}`, type: "compass-folder", parent: null, createdBy: owner.id, createdAt: stamp, updatedAt: stamp },
		{ rid: datasetRid, name: typeId, type: "dataset", parent: "ri.compass.main.folder.home", createdBy: owner.id, createdAt: stamp, updatedAt: stamp },
	);
	schemas.push({
		datasetRid,
		branchId: "master",
		fields: [
			{ name: "id", type: "STRING", nullable: false },
			{ name: "status", type: "STRING", nullable: true },
		],
	});
	transactions.push({ rid: `${datasetRid}.txn1`, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: stamp, closedAt: stamp });
	const content = "id,status\na,open\n";
	files.push({ datasetRid, transactionRid: `${datasetRid}.txn1`, path: "data.csv", sizeBytes: content.length, content });
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const flow = (folderRid: string, name: string) => ({
	folderRid,
	name,
	definition: {
		type: "v2",
		v2: {
			nodes: [
				{ id: "n-open", type: "stateValue", data: { value: "open" } },
				{ id: "n-closed", type: "stateValue", data: { value: "closed" } },
			],
			edges: [{ id: "e", type: "stateToState", source: "n-open", target: "n-closed", data: { manualOnly: true } }],
		},
	},
});

test("process instances refuse datasets the caller cannot write", async () => {
	const created = await call(intruder, "POST", "/v2/process/create", flow(intruderFolder, `intruder flow ${suffix}`));
	expect(created.status).toBe(200);
	const processRid = (await created.json()).rid as string;
	const instance = await call(intruder, "POST", `/v2/process/${processRid}/instances/create`, {
		typeId,
		primaryKey: "a",
		stateProperty: "status",
	});
	expect([403, 404]).toContain(instance.status);
	expect(recordsNow(datasetRid).find((row) => row.id === "a")?.status).toBe("open");
	const ownProcess = await call(owner, "POST", "/v2/process/create", flow(ownerFolder, `owner flow ${suffix}`));
	expect(ownProcess.status).toBe(200);
	const ownProcessRid = (await ownProcess.json()).rid as string;
	const own = await call(owner, "POST", `/v2/process/${ownProcessRid}/instances/create`, {
		typeId,
		primaryKey: "a",
		stateProperty: "status",
	});
	expect(own.status).toBe(200);
	const ownRid = (await own.json()).rid as string;
	const moved = await call(intruder, "POST", `/v2/process/${ownProcessRid}/instances/${ownRid}/transition`, { to: "closed" });
	expect([403, 404]).toContain(moved.status);
	expect(recordsNow(datasetRid).find((row) => row.id === "a")?.status).toBe("open");
});

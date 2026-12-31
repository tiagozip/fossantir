import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { resources, transactions } from "../lib/store";
import { loadServices } from "../router";
import { startRun } from "../services/build2";
import { call, newUser } from "./sec-svc-21-helpers";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("the spec of a run names its dataset and is hidden from users who cannot read it", async () => {
	const owner = await newUser("run-spec-owner");
	const outsider = await newUser("run-spec-outsider");
	setOrganizationMembers(createOrganization(`run-spec-${owner.id}`).rid, [owner.id]);
	setOrganizationMembers(createOrganization(`run-spec-${outsider.id}`).rid, [outsider.id]);
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push({ rid: datasetRid, name: "run spec", type: "dataset", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: stamp, updatedAt: stamp });
	transactions.push({ rid: `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: stamp, closedAt: stamp });
	const run = await startRun(datasetRid, "develop");

	for (const path of [`get-historical-jobspec/${run.jobRid}:spec`, `get-historical-jobspec/${run.jobRid}.spec`, `${run.jobRid}:spec`]) {
		const response = await call(owner, "GET", `/build2/api/jobspecs/${path}`);
		expect(response.status).toBe(200);
		const spec = await response.json();
		expect(spec.rid).toBe(path.replace("get-historical-jobspec/", ""));
		expect(spec.outputSpecs[0].datasetLocator).toMatchObject({ datasetRid, branchId: "develop" });
		expect((await call(outsider, "GET", `/build2/api/jobspecs/${path}`)).status).toBe(404);
	}
	expect((await call(owner, "GET", "/build2/api/jobspecs/get-historical-jobspec/missing")).status).toBe(404);
});

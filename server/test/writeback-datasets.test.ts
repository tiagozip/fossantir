import { expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import type { Ctx, Service } from "../router";
import { writebackDatasets } from "../services/objects-writeback";

const call = async (
	service: Service,
	method: string,
	path: string,
	body: unknown = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	} satisfies Ctx);
	expect(response).toBeDefined();
	if (!response) throw new Error(`no response for ${method} ${path}`);
	return { response, data: response.status === 204 ? null : await response.json() };
};

const flightsDatasetRid = "ri.foundry.main.dataset.flights";

test("batchGet returns seeded writeback datasets for dataset-backed object types", async () => {
	const { response, data } = await call(
		writebackDatasets,
		"POST",
		"/objects-writeback/api/writeback/batchGet",
		{ writebackDatasetRids: [flightsDatasetRid] },
	);
	expect(response.status).toBe(200);
	const wb = data.writebackDatasets[flightsDatasetRid];
	expect(wb).toBeDefined();
	expect(wb.rid).toBe(flightsDatasetRid);
	expect(wb.objectType).toBe("ri.ontology.main.object-type.flights");
	expect(wb.outputMode).toBe("DATASET");
});

test("batchGet omits unknown rids and keeps a nonempty map for known ones", async () => {
	const { data } = await call(
		writebackDatasets,
		"POST",
		"/objects-writeback/api/writeback/batchGet",
		{
			writebackDatasetRids: [flightsDatasetRid, "ri.foundry.main.dataset.nope"],
		},
	);
	expect(Object.keys(data.writebackDatasets)).toEqual([flightsDatasetRid]);
});

test("batchGet rejects malformed rids with 400", async () => {
	const { response } = await call(
		writebackDatasets,
		"POST",
		"/objects-writeback/api/writeback/batchGet",
		{ writebackDatasetRids: [42] },
	);
	expect(response.status).toBe(400);
});

test("getDatasetsForObjectType and status report the seeded writeback dataset", async () => {
	const listed = await call(
		writebackDatasets,
		"POST",
		"/objects-writeback/api/writeback/getDatasetsForObjectType/ri.ontology.main.object-type.flights",
		{},
	);
	expect(
		listed.data.writebackDatasets.some(
			(wb: { rid: string }) => wb.rid === flightsDatasetRid,
		),
	).toBe(true);

	const status = await call(
		writebackDatasets,
		"POST",
		"/objects-writeback/api/writeback/status",
		{ writebackDatasets: [flightsDatasetRid] },
	);
	expect(status.data.statuses[flightsDatasetRid].type).toBe("upToDate");
});

test("deleteBranch removes only the selected writeback snapshot and status", async () => {
	const { data: created } = await call(writebackDatasets, "POST", "/objects-writeback/api/writeback/datasets", {
		objectType: "flights",
	});
	const rid = created.rid as string;
	const target = "ri.ontology.main.branch.writeback-test";
	const sibling = "ri.ontology.main.branch.writeback-sibling";
	for (const ontologyBranchRid of [target, sibling]) {
		const { response } = await call(writebackDatasets, "POST", `/objects-writeback/api/writeback/datasets/${rid}/build`, { ontologyBranchRid });
		expect(response.status).toBe(200);
	}
	const state = () => kvGet<{ branches: Record<string, Record<string, { type: string }>> }>("objects-writeback", "writeback");
	const { response } = await call(writebackDatasets, "DELETE", `/objects-writeback/api/writeback/datasets/${rid}/branch/${target}`);
	expect(response.status).toBe(204);
	expect((await state())?.branches[rid]).toEqual({ [sibling]: { type: "upToDate", upToDate: {} } });
	expect((await pg`select id from branches where dataset_rid = ${rid} order by id`).map(({ id }) => id)).toEqual(["master", sibling]);
	expect((await pg`select branch_id from dataset_schemas where dataset_rid = ${rid} order by branch_id`).map(({ branch_id }) => branch_id)).toEqual(["master", sibling]);
	expect((await pg`select branch_id from files join transactions on transaction_rid = transactions.rid where files.dataset_rid = ${rid} order by branch_id`).map(({ branch_id }) => branch_id)).toEqual(["master", sibling]);
	const registration = await call(writebackDatasets, "GET", `/objects-writeback/api/writeback/datasets/${rid}`);
	expect(registration.data.rid).toBe(rid);
	await call(writebackDatasets, "DELETE", `/objects-writeback/api/writeback/resources/${rid}`);
});

test("deleteDatasetResources removes generated output and keeps the source dataset", async () => {
	const { data: created } = await call(writebackDatasets, "POST", "/objects-writeback/api/writeback/datasets", {
		objectType: "flights",
	});
	const rid = created.rid as string;
	const { response } = await call(writebackDatasets, "DELETE", `/objects-writeback/api/writeback/resources/${rid}`);
	expect(response.status).toBe(204);
	const { data: batch } = await call(writebackDatasets, "POST", "/objects-writeback/api/writeback/batchGet", {
		writebackDatasetRids: [rid, flightsDatasetRid],
	});
	expect(Object.keys(batch.writebackDatasets)).toEqual([flightsDatasetRid]);
	const { data: status } = await call(writebackDatasets, "POST", "/objects-writeback/api/writeback/status", { writebackDatasets: [rid] });
	expect(status.statuses[rid]).toEqual({ type: "notIndexed", notIndexed: {} });
	expect(await pg`select rid from resources where rid in (${rid}, ${flightsDatasetRid})`).toEqual([{ rid: flightsDatasetRid }]);
	expect(await pg`select rid from transactions where dataset_rid = ${rid}`).toEqual([]);
	expect(await pg`select path from files where dataset_rid = ${rid}`).toEqual([]);
});

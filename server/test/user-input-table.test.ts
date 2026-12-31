import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { createPipelineWithSnapshot } from "../services/eddie";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`No handler for ${path}`);
	return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
};

test("validate and version a pipeline input table", async () => {
	const { pipelineRid, sandboxId } = createPipelineWithSnapshot("Input table fixture", null, {});
	const schema = { fields: [{ name: "title", type: { types: [{ physicalType: { type: "string", string: {} } }] } }] };
	const rows = [[{ type: "string", string: { value: "original" } }]];
	const request = { pipelineRid, sandboxId, schema, rows, displayName: "Original" };
	expect(await call("POST", "/eddie/api/user-input-table/validate", request)).toEqual({ status: 200, body: { errors: [] } });
	const invalid = await call("POST", "/eddie/api/user-input-table/validate", { schema, rows: [[]] });
	expect(invalid.body.errors).toEqual([{ type: "invalidManuallyEnteredRowSize", invalidManuallyEnteredRowSize: { rowIndex: 0 } }]);
	const mismatch = await call("POST", "/eddie/api/user-input-table/validate", { schema, rows: [[{ type: "integer", integer: { value: 7 } }]] });
	expect(mismatch.body.errors).toMatchObject([{ type: "wrongType", wrongType: { expectedType: "string", actualType: "integer" } }]);
	const numericSchema = { fields: [{ name: "amount", type: { type: "decimalStronglyTyped" } }, { name: "count", type: { type: "bigLong" } }] };
	const numericRows = [[{ type: "decimalStronglyTyped", decimalStronglyTyped: { value: "12.5" } }, { type: "bigLong", bigLong: { value: "4" } }]];
	expect((await call("POST", "/eddie/api/user-input-table/validate", { schema: numericSchema, rows: numericRows })).body.errors).toEqual([]);
	const fractional = [[numericRows[0][0], { type: "bigLong", bigLong: { value: "4.5" } }]];
	expect((await call("POST", "/eddie/api/user-input-table/validate", { schema: numericSchema, rows: fractional })).body.errors).toMatchObject([{ type: "wrongType" }]);

	const markingId = crypto.randomUUID();
	const markingState = await kvGet<{ markings?: unknown[] }>("multipass-markings", "state");
	await kvSet("multipass-markings", "state", { ...markingState, markings: [...(markingState?.markings ?? []), { id: markingId, categoryId: "fixture", access: [currentUser().id] }] });
	const created = await call("POST", "/eddie/api/user-input-table/create", { ...request, markings: [markingId] });
	expect(created.status).toBe(200);
	const { tableId, versionId } = created.body;
	expect(await call("GET", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/markings`)).toEqual({ status: 200, body: { cbacMarkings: [markingId] } });
	const editedRows = [[{ type: "string", string: { value: "edited" } }]];
	const next = await call("POST", `/eddie/api/user-input-table/${tableId}/snapshot`, { ...request, fromVersion: versionId, rows: editedRows, displayName: "Edited" });
	expect(next.status).toBe(200);
	expect(next.body.newVersion).not.toBe(versionId);
	expect((await call("POST", `/eddie/api/user-input-table/${tableId}/snapshot`, { ...request, fromVersion: versionId })).status).toBe(409);
	expect((await call("GET", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/version/${versionId}`)).body).toEqual({ rows, schema });
	expect((await call("GET", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/version/${next.body.newVersion}`)).body).toEqual({ rows: editedRows, schema });
	expect((await call("PUT", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/version-metadata`, { version: versionId })).body.metadata.displayName).toBe("Original");
	expect((await call("GET", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/version/missing-version`)).status).toBe(404);
	expect((await call("GET", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/version/constructor`)).status).toBe(404);
	expect((await call("PUT", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/version-metadata`, { version: "constructor" })).status).toBe(404);
	expect((await call("PUT", `/eddie/api/user-input-table/${pipelineRid}/tables`, { sandboxId })).body.tables).toMatchObject([{ tableId, versionId: next.body.newVersion, metadata: { displayName: "Edited" } }]);
	createPipelineWithSnapshot("References input", null, { pipelineRid, sandboxId, parameter: { type: "userInputTable", userInputTable: { id: tableId, versionId } } });
	expect((await call("PUT", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/sandbox-usages`, {})).body.usages).toEqual([{ sandboxId }]);
	expect((await call("PUT", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/sandbox-usages`, { sandboxIds: ["other"] })).body.usages).toEqual([]);
	expect((await call("DELETE", `/eddie/api/user-input-table/${pipelineRid}/${tableId}`)).status).toBe(204);
	expect((await call("GET", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/version/${versionId}`)).status).toBe(404);
	expect(await call("PUT", `/eddie/api/user-input-table/${pipelineRid}/tables`, { sandboxId })).toEqual({ status: 200, body: { tables: [] } });
});

test("input table snapshots serialize competing edits and isolate pipelines", async () => {
	const { pipelineRid, sandboxId } = createPipelineWithSnapshot("Concurrent input fixture", null, {});
	const other = createPipelineWithSnapshot("Other input fixture", null, {});
	const schema = { fields: [{ name: "count", type: "integer" }] };
	const request = { pipelineRid, sandboxId, schema, rows: [[{ type: "integer", integer: 1 }]], displayName: "Initial" };
	const created = await call("POST", "/eddie/api/user-input-table/create", request);
	expect(created.status).toBe(200);
	const { tableId, versionId } = created.body;
	try {
		const edits = await Promise.all([2, 3].map((value) => call("POST", `/eddie/api/user-input-table/${tableId}/snapshot`, {
			...request,
			fromVersion: versionId,
			rows: [[{ type: "integer", integer: value }]],
			displayName: `Edit ${value}`,
		})));
		expect(edits.map(({ status }) => status).sort()).toEqual([200, 409]);
		const winnerIndex = edits.findIndex(({ status }) => status === 200);
		const winnerVersion = edits[winnerIndex].body.newVersion;
		expect(edits.find(({ status }) => status === 409)?.body.parameters.latestVersion).toBe(winnerVersion);
		expect((await call("GET", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/version/${winnerVersion}`)).body.rows).toEqual([[{ type: "integer", integer: winnerIndex + 2 }]]);
		expect((await call("GET", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/version/${versionId}`)).body.rows).toEqual(request.rows);
		expect((await call("GET", `/eddie/api/user-input-table/${other.pipelineRid}/${tableId}/markings`)).status).toBe(404);
		expect((await call("DELETE", `/eddie/api/user-input-table/${other.pipelineRid}/${tableId}`)).status).toBe(404);
		expect((await call("PUT", `/eddie/api/user-input-table/${other.pipelineRid}/tables`, {})).body.tables).toEqual([]);
		expect((await call("PUT", `/eddie/api/user-input-table/${pipelineRid}/${tableId}/version-metadata`, { version: winnerVersion })).body.metadata.displayName).toBe(`Edit ${winnerIndex + 2}`);
	} finally {
		expect((await call("DELETE", `/eddie/api/user-input-table/${pipelineRid}/${tableId}`)).status).toBe(204);
	}
});

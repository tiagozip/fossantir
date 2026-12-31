import { expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";

const base = "/ai-fde/api";
const call = async (path: string, method = "GET", body?: unknown, status = 200) => {
	const url = new URL(`http://localhost${path.startsWith(base) ? path : `${base}${path}`}`);
	const response = await dispatch(new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) }), url, url.pathname);
	expect(response?.status).toBe(status);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return status === 204 ? undefined : response.json();
};

const execute = async (rid: string, version: string) => {
	const url = new URL(`http://localhost/function-executor/api/functions/${rid}/versions/${version}/executeUntyped`);
	const response = await dispatch(new Request(url, { method: "POST", body: "{}", headers: { "content-type": "application/json" } }), url, url.pathname);
	expect(response?.status).toBe(200);
	const result = await response?.json();
	expect(result.executionResult.type).toBe("success");
	return result.executionResult.success.returnValue.rows;
};

test("stored procedures share persisted versions and publish executable functions", async () => {
	await loadServices();
	const securityRid = "ri.compass.main.folder.proj-demo";
	const created = await call("/ai-fde/api/storedProcedures", "POST", { securityRid, name: "Example", version: "worksheet-1", query: { query: "select 11 as answer" } });
	const rid = created.storedProcedure.rid;
	expect((await call(`/storedProcedures/${rid}`)).storedProcedure.name).toBe("Example");
	const second = await call(`/storedProcedures/${rid}/specs`, "POST", { version: "worksheet-2", query: { query: "select 22 as answer" } });
	expect((await call(`/storedProcedures/${rid}/specs/${second.specUuid}`)).query.query).toBe("select 22 as answer");
	const page = (await call(`/storedProcedures/${rid}/specs/page`, "POST", { pageSize: 1 })).specs;
	expect(page.values).toHaveLength(1);
	expect(page.nextPageToken).toBe("1");
	const next = (await call(`/storedProcedures/${rid}/specs/page`, "POST", { pageSize: 1, pageToken: page.nextPageToken })).specs;
	expect(next.values[0].specUuid).not.toBe(page.values[0].specUuid);
	expect((await call(`/storedProcedures/${securityRid}`, "POST", {})).storedProcedures.some((p: { rid: string }) => p.rid === rid)).toBe(true);
	expect((await call("/bulk/storedProcedures", "POST", { storedProcedureRids: [rid, "missing"] })).storedProcedures.map((p: { rid: string }) => p.rid)).toEqual([rid]);
	expect((await call("/storedProcedures/bulk/specs", "POST", { specUuids: [second.specUuid] })).specs[0].version).toBe("worksheet-2");
	const published = await call(`/storedProcedures/${rid}/specs/${second.specUuid}/functions/publish`, "POST", { displayName: "Example function", functionVersion: "1.0.0" });
	expect(await execute(published.functionRid, "1.0.0")).toEqual([[22]]);
	const third = await call(`/storedProcedures/${rid}/specs`, "POST", { version: "worksheet-3", query: "select 33 as answer" });
	const updated = await call(`/storedProcedures/${rid}/specs/${third.specUuid}/functions/update`, "POST", { functionVersion: "2.0.0" });
	expect(updated.functionRid).toBe(published.functionRid);
	expect(await execute(updated.functionRid, "2.0.0")).toEqual([[33]]);
	const combined = await call(`/storedProcedures/${rid}/specs/withFunction`, "POST", { storedProcedureParams: { version: "worksheet-4", query: { query: "select 44 as answer" } }, functionParams: { functionVersion: "3.0.0" } });
	expect(combined.functionRid).toBe(published.functionRid);
	expect(await execute(combined.functionRid, "3.0.0")).toEqual([[44]]);
	await call(`/storedProcedures/${rid}/specs/withFunction`, "POST", { storedProcedureParams: { version: "bad", query: "select 0" }, functionParams: { functionVersion: "3.0.0" } }, 409);
	expect(await pg`select uuid from stored_procedure_specs where procedure_rid = ${rid} and version = 'bad'`).toHaveLength(0);
	const direct = await call("/storedProcedures/withFunction", "POST", { storedProcedureParams: { securityRid, version: "worksheet-1", query: { query: "select 55 as answer" } }, functionParams: { displayName: "Direct", functionVersion: "1.0.0" } });
	expect(await execute(direct.functionRid, "1.0.0")).toEqual([[55]]);
	expect((await call(`/storedProcedures/${rid}/specs/${combined.specUuid}`)).functionVersion).toBe("3.0.0");
	expect((await call(`/storedProcedures/${rid}/specs/${second.specUuid}`)).functionVersion).toBe("1.0.0");
	await call(`/storedProcedures/${rid}/specs`, "POST", { version: "worksheet-2", query: "select 999" }, 409);
	expect((await call(`/storedProcedures/${rid}/specs/${second.specUuid}`)).query.query).toBe("select 22 as answer");
	await call(`/storedProcedures/${rid}/specs/${second.specUuid}/functions/publish`, "POST", {}, 409);
	await call(`/storedProcedures/${rid}/specs/${direct.specUuid}`, "GET", undefined, 404);
	await call(`/storedProcedures/${rid}/specs/${direct.specUuid}/functions/update`, "POST", { functionVersion: "4.0.0" }, 404);
	expect((await call("/bulk/storedProcedures", "POST", { storedProcedureRids: [] })).storedProcedures).toEqual([]);
	expect((await call("/storedProcedures/bulk/specs", "POST", { specUuids: [] })).specs).toEqual([]);
	const before = (await pg`select count(*)::int as count from stored_procedures`)[0].count;
	await call("/storedProcedures/withFunction", "POST", { storedProcedureParams: { securityRid, version: "bad", query: "select 0" }, functionParams: { functionVersion: "invalid" } }, 400);
	expect((await pg`select count(*)::int as count from stored_procedures`)[0].count).toBe(before);
	await call(`/storedProcedures/${rid}`, "DELETE", undefined, 204);
	await call(`/storedProcedures/${rid}`, "GET", undefined, 404);
	expect(await pg`select uuid from stored_procedure_specs where procedure_rid = ${rid}`).toHaveLength(0);
	await call(`/storedProcedures/${direct.storedProcedureRid}`, "DELETE", undefined, 204);
});

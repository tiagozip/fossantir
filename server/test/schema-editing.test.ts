import { expect, test } from "bun:test";
import { pg } from "../db";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import metadata from "../services/foundry-metadata";
import { executeSqlQuery } from "../services/foundry-sql-server";

const call = async (rid: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost/foundry-metadata/api/schemas/datasets/${rid}/branches/master`);
	const response = await metadata.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => payload });
	if (!response) throw new Error(`Unhandled ${method}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("schema edits persist and subsequent planner and SQL reads apply new types", async () => {
	const rid = createDatasetAt(`/Home/Schema-${crypto.randomUUID()}`);
	const fields = [
		{ name: "amount", type: "STRING", nullable: true },
		{ name: "enabled", type: "STRING", nullable: true },
	];
	commitCsv(rid, "master", "SNAPSHOT", "amount,enabled\n12,true\ninvalid,false\n", fields);
	expect((await execute(scan(rid))).rows).toEqual([["12", "true"], ["invalid", "false"]]);
	const before = await call(rid, "GET");
	const typed = [{ ...fields[0], type: "INTEGER" }, { ...fields[1], type: "BOOLEAN" }];
	const edited = await call(rid, "POST", { fieldSchemaList: typed });
	expect(edited.versionId).not.toBe(before.versionId);
	expect((await call(rid, "GET")).schema.fieldSchemaList).toEqual(typed.map(field => ({ ...field, customMetadata: {} })));
	expect((await execute(scan(rid))).rows).toEqual([[12, true], [null, false]]);
	expect((await executeSqlQuery(`SELECT * FROM "${rid}"`)).rows).toEqual([[12, true], [null, false]]);
	const persisted = await pg`select fields from dataset_schemas where dataset_rid = ${rid} and branch_id = 'master'`;
	expect(persisted[0].fields).toEqual(typed);
});

import { expect, test } from "bun:test";
import { pg } from "../db";
import catalog from "../services/foundry-catalog";
import { call } from "./conjure-call";
import { conjureRequest } from "./helpers/conjure-request";

test("rollback rewinds catalog views, persists aborted transactions and resets output", async () => {
	const rid = `ri.foundry.main.dataset.rollback-${crypto.randomUUID()}`;
	const root = `/foundry-catalog/api/catalog/datasets/${rid}`;
	await call(catalog, "POST", "/foundry-catalog/api/catalog/datasets", { datasetRid: rid, name: "Rollback" });
	const ids: string[] = [];
	for (const value of ["before", "after"]) {
		const txn = await (await call(catalog, "POST", `${root}/transactions`, { type: "SNAPSHOT" })).json();
		ids.push(txn.rid);
		await call(catalog, "POST", `${root}/transactions/${txn.rid}/files/register`, [{ logicalPath: `${value}.csv`, content: `value\n${value}\n` }]);
		await call(catalog, "POST", `${root}/transactions/${txn.rid}/commit`);
	}
	const response = await conjureRequest("POST", "/build2/api/rollback/rollback", { outputRid: rid, branch: "master", rollbackRequest: { type: "catalogDatasetRollback", catalogDatasetRollback: { newLatestTransaction: ids[0] } } });
	expect(response.status).toBe(200);
	expect((await response.json()).type).toBe("success");
	expect((await (await call(catalog, "GET", `${root}/branches2/master`)).json()).transactionRid).toBe(ids[0]);
	expect((await (await call(catalog, "GET", `${root}/views2/master/files`)).json()).values[0].logicalPath).toBe("before.csv");
	expect((await pg`select status from transactions where rid = ${ids[1]}`)[0].status).toBe("ABORTED");
	const rejected = await (await conjureRequest("POST", "/build2/api/rollback/rollback", { outputRid: rid, branch: "other", rollbackRequest: { type: "resetOutput" } })).json();
	expect(rejected.error.type).toBe("branchNotFound");
	const reset = await conjureRequest("POST", "/build2/api/rollback/rollback", { outputRid: rid, branch: "master", rollbackRequest: { type: "resetOutput", resetOutput: {} } });
	expect(reset.status).toBe(200);
	expect((await reset.json()).type).toBe("success");
	expect((await (await call(catalog, "GET", `${root}/branches2/master`)).json()).transactionRid).toBeNull();
	expect((await pg`select status from transactions where rid = ${ids[0]}`)[0].status).toBe("ABORTED");
});

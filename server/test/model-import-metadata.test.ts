import { beforeAll, expect, test } from "bun:test";
import { files, resources, transactions } from "../lib/store";
import { loadServices } from "../router";
import { admin, sendAs } from "./_as-user";

beforeAll(loadServices);

test("model metadata sits beside the uploaded model instead of shadowing it", async () => {
	const now = new Date().toISOString();
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	resources.push({ rid: datasetRid, name: "large model", type: "dataset", parent: null, createdBy: admin.id, createdAt: now, updatedAt: now });
	transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "OPEN", type: "SNAPSHOT", startedAt: now, closedAt: null });
	files.push({ path: "model.zip", datasetRid, transactionRid, sizeBytes: 3, bytes: new Uint8Array([1, 2, 3]) });
	const modelType = `runtime-${crypto.randomUUID()}`;
	const post = (type: string) => sendAs(admin, "POST", `/foundry-ml/api/import/v1/dataset/${datasetRid}/transaction/${transactionRid}/file/model.zip`, { type: "v1", v1: { modelType: type } });
	expect((await post("first")).status).toBe(204);
	expect((await post(modelType)).status).toBe(204);
	const stored = files.filter((file) => file.transactionRid === transactionRid);
	expect(stored.map((file) => file.path).sort()).toEqual(["model.zip", "model_metadata.json"]);
	expect(stored.find((file) => file.path === "model.zip")?.bytes).toEqual(new Uint8Array([1, 2, 3]));
	const transaction = transactions.find((item) => item.rid === transactionRid);
	if (transaction) transaction.status = "COMMITTED";
	const environments = (await sendAs(admin, "GET", "/foundry-ml/api/import/v1/environments")).data;
	expect(environments).toContain(modelType);
	expect(environments).not.toContain("first");
});

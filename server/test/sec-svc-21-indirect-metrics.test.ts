import { afterAll, beforeAll, expect, test } from "bun:test";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import { files, resources, schemas, transactions } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const datasetRid = `ri.foundry.main.dataset.sec21-metric-${suffix}`;
const txnRid = `ri.foundry-catalog.main.transaction.sec21-metric-${suffix}`;
const prefix = "/foundry-ml/api/metrics/indirect/v1";
const chart = '{"title":"revenue","secret":"masked column value"}';

beforeAll(async () => {
	await loadServices();
	const stamp = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name: `sec21-metric-${suffix}`,
		type: "dataset",
		parent: "ri.compass.main.folder.0",
		createdBy: "seed",
		createdAt: stamp,
		updatedAt: stamp,
	});
	transactions.push({
		rid: txnRid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});
	files.push({ path: "chart.json", datasetRid, transactionRid: txnRid, sizeBytes: chart.length, content: chart });
	schemas.push({
		datasetRid,
		branchId: "master",
		fields: [
			{ name: "title", type: "STRING", nullable: true },
			{ name: "secret", type: "STRING", nullable: true },
		],
	});
	attachPolicy(datasetRid, "gps:view", {
		condition: { type: "true" },
		columnPolicies: { secret: { type: "false" } },
	});
});

afterAll(() => {
	clearPolicies(datasetRid);
});

test("indirect metric values refuse raw file bytes when a row or column policy applies", async () => {
	const reader = await newUser("sec21-metric-reader");
	const reference = { foundryDatasetFile: { datasetRid, transactionRid: txnRid, path: "chart.json" } };

	const asJson = await call(reader, "POST", `${prefix}/bar-chart`, reference);
	expect(asJson.status).toBe(403);
	expect(await asJson.text()).not.toContain("masked column value");

	const asImage = await call(reader, "POST", `${prefix}/image`, reference);
	expect(asImage.status).toBe(403);
	expect(await asImage.text()).not.toContain("masked column value");
});

test("indirect metric values still serve a dataset with no policy", async () => {
	const reader = await newUser("sec21-metric-reader");
	const openRid = `ri.foundry.main.dataset.sec21-open-${suffix}`;
	const openTxn = `ri.foundry-catalog.main.transaction.sec21-open-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid: openRid,
		name: `sec21-open-${suffix}`,
		type: "dataset",
		parent: "ri.compass.main.folder.0",
		createdBy: "seed",
		createdAt: stamp,
		updatedAt: stamp,
	});
	transactions.push({
		rid: openTxn,
		datasetRid: openRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});
	files.push({ path: "chart.json", datasetRid: openRid, transactionRid: openTxn, sizeBytes: chart.length, content: chart });
	const response = await call(reader, "POST", `${prefix}/bar-chart`, {
		foundryDatasetFile: { datasetRid: openRid, transactionRid: openTxn, path: "chart.json" },
	});
	expect(response.status).toBe(200);
	expect((await response.json()).title).toBe("revenue");
});

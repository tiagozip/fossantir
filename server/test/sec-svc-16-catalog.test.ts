import { beforeAll, expect, test } from "bun:test";
import { resources } from "../lib/store";
import { call, prepareFixture } from "./sec-svc-16-helpers";

let f: Awaited<ReturnType<typeof prepareFixture>>;
beforeAll(async () => {
	f = await prepareFixture("catalog");
});

test("createDataset refuses a rid that already names another resource", async () => {
	const before = resources.filter((r) => r.rid === f.projectA).length;
	for (const route of ["/foundry-catalog/api/catalog/datasets", "/foundry-catalog/api/catalog/createDataset2"]) {
		const res = await call(f.alice, "POST", route, { datasetRid: f.projectA, name: "hijack", parentFolderRid: f.projectA });
		expect(res.status).toBe(400);
	}
	const root = await call(f.alice, "POST", "/foundry-catalog/api/catalog/datasets", { datasetRid: "ri.compass.main.folder.0", name: "hijack", parentFolderRid: f.projectA });
	expect(root.status).toBe(400);
	expect(resources.filter((r) => r.rid === f.projectA).length).toBe(before);
	expect(resources.filter((r) => r.rid === "ri.compass.main.folder.0").length).toBe(1);
	expect(resources.find((r) => r.rid === f.projectA)?.type).toBe("compass-project");
});

test("createDataset is idempotent for an existing dataset rid", async () => {
	const res = await call(f.alice, "POST", "/foundry-catalog/api/catalog/datasets", { datasetRid: f.datasetA, name: "again", parentFolderRid: f.projectA });
	expect(res.status).toBe(200);
});

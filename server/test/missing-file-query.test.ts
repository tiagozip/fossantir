import { expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { registerExtraSeed } from "../lib/seed-extra";
import { dataDir, files, flush } from "../lib/store";
import objects from "../services/object-set-service";

registerExtraSeed();
await flush();

const query = async () => {
	const path = "/object-set-service/api/objectSets/objects";
	const url = new URL(`http://localhost:5580${path}`);
	const response = await objects.handle({
		req: new Request(url, { method: "PUT" }),
		url,
		path,
		method: "PUT",
		body: async () => ({
			objectSet: { type: "base", base: { objectTypeId: "airports" } },
			pageSize: 10,
		}),
	});
	return response as Response;
};

test("object queries survive a dataset file missing on disk", async () => {
	const airports = files.find(
		(file) =>
			file.datasetRid === "ri.foundry.main.dataset.airports" &&
			file.path === "data.csv",
	);
	const target = join(dataDir, airports?.location ?? "");
	expect(existsSync(target)).toBe(true);
	const backup = `${target}.bak`;
	renameSync(target, backup);
	try {
		const response = await query();
		const body = await response.json();
		if (response.status === 200) {
			expect(Array.isArray(body.data)).toBe(true);
			return;
		}
		expect(body.errorCode).toBeString();
		expect(body.errorInstanceId).toBeString();
	} finally {
		renameSync(backup, target);
		expect(readFileSync(target, "utf8").length).toBeGreaterThan(0);
	}
});

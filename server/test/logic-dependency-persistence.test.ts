import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { admin, sendAs } from "./_as-user";

beforeAll(loadServices);

test("logic dependency updates are stored", async () => {
	const now = new Date().toISOString();
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	resources.push({ rid: datasetRid, name: "logic", type: "dataset", parent: null, createdBy: admin.id, createdAt: now, updatedAt: now });
	const update = await sendAs(admin, "POST", "/stream-worker/api/stream-worker/updateLogicDependencies", { updates: [{ datasetRid, branch: "master", logicVersion: "2.0.0" }] });
	expect(update.status).toBe(200);
	const stored = await kvGet<{ entries: [string, { logicVersion: string }][] }>("stream-worker", "logic-dependencies");
	expect(stored?.entries.find(([key]) => key === `${datasetRid}:master`)?.[1].logicVersion).toBe("2.0.0");
});

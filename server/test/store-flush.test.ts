import { afterAll, expect, test } from "bun:test";
import { pg } from "../db";
import {
	branches,
	flush,
	flushState,
	resources,
	writeAllTables,
} from "../lib/store";

const rid = `ri.test.main.resource.flush-${crypto.randomUUID()}`;

afterAll(async () => {
	for (let i = branches.length - 1; i >= 0; i--)
		if (branches[i].datasetRid === rid) branches.splice(i, 1);
	const index = resources.findIndex((item) => item.rid === rid);
	if (index !== -1) resources.splice(index, 1);
	await flush();
});

const count = async (table: string, key: string) =>
	(await pg.unsafe(`select count(*)::int as n from ${table} where rid = $1`, [key]))[0].n as number;

test("a failure in a later table rolls back the whole flush", async () => {
	const now = new Date().toISOString();
	resources.push({
		rid,
		name: "flush probe",
		type: "compass-folder",
		parent: null,
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
	});
	const broken = {
		id: "master",
		rid: `${rid}.branch`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: "not a timestamp",
	};
	branches.push(broken);
	await expect(writeAllTables()).rejects.toThrow();
	expect(await count("resources", rid)).toBe(0);
	branches.splice(branches.indexOf(broken), 1);
	await writeAllTables();
	expect(await count("resources", rid)).toBe(1);
});

test("a failed flush is reported in flush state and recovers on the next one", async () => {
	const now = new Date().toISOString();
	const broken = {
		id: "master",
		rid: `${rid}.broken`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: "still not a timestamp",
	};
	branches.push(broken);
	const before = flushState().failures;
	await flush();
	expect(flushState().ok).toBe(false);
	expect(flushState().failures).toBe(before + 1);
	broken.createdAt = now;
	await flush();
	expect(flushState().ok).toBe(true);
	expect(await count("branches", broken.rid)).toBe(1);
});

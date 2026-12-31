import { beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

beforeAll(loadServices);

const base = "/quiver/api/analysis/v1";

test("history pages run oldest to newest and keep who saved each version", async () => {
	const alice = await newUser("history-alice");
	const bob = await newUser("history-bob");
	const created = await (await call(alice, "POST", `${base}/create`, { value: '{"n":1}' })).json();
	const { rid } = created;
	let prevKey = created.stateId;
	for (const [index, user] of [bob, alice, bob].entries()) {
		const saved = await call(user, "POST", `${base}/update/${rid}`, { value: JSON.stringify({ n: index + 2 }), prevKey });
		expect(saved.status).toBe(200);
		prevKey = (await saved.json()).stateId;
	}
	const page = async (request: object) => (await (await call(alice, "POST", `${base}/analysisHistory/${rid}`, request)).json()).history;
	const latest = await page({ size: 2 });
	expect(latest.map((entry: { version: number }) => entry.version)).toEqual([3, 4]);
	const older = await page({ version: latest[0].version - 1, size: 2 });
	expect(older.map((entry: { version: number }) => entry.version)).toEqual([1, 2]);
	expect([...older, ...latest].map((entry) => entry.userId)).toEqual([alice.id, bob.id, alice.id, bob.id]);
	expect(Number.isNaN(Date.parse(latest[1].writtenTimestamp))).toBe(false);
	expect((await page({ size: 1 }))[0].version).toBe(4);
});

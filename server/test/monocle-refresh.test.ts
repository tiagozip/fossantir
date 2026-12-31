import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { setDependencies } from "../lib/dependency-graph";
import monocle from "../services/monocle";

const get = async (path: string) => {
	const url = new URL(path, "http://localhost");
	const response = await monocle.handle({ path: url.pathname, url, method: "GET", req: new Request(url), body: async () => ({}) });
	expect(response?.status).toBe(200);
	return response?.json();
};

test("refresh increments the persisted lineage refresh version", async () => {
	const before = await get("/monocle/api/refresh/status");
	const first = await get("/monocle/api/refresh");
	await setDependencies("ri.foundry.main.dataset.flights", [{ rid: "ri.foundry.main.dataset.airports" }]);
	const second = await get("/monocle/api/refresh");
	expect(first.refreshStartTimeEpoch).toBeGreaterThan(before.refreshStartTimeEpoch);
	expect(second.refreshStartTimeEpoch).toBeGreaterThan(first.refreshStartTimeEpoch);
	expect(Number(second.version)).toBe(Number(first.version) + 1);
	const state = await kvGet<{ settings: { refreshVersion: number; lineageSnapshot: Array<{ from: string; to: string }> } }>("monocle", "state");
	expect(state?.settings.refreshVersion).toBe(Number(second.version));
	expect(state?.settings.lineageSnapshot.some((edge) => edge.from === "ri.foundry.main.dataset.airports" && edge.to === "ri.foundry.main.dataset.flights")).toBe(true);
	expect(await get("/monocle/api/refresh/status")).toEqual(second);
	const concurrent = await Promise.all([get("/monocle/api/refresh"), get("/monocle/api/refresh"), get("/monocle/api/refresh")]);
	expect(concurrent.map((entry) => Number(entry.version)).sort((a, b) => a - b)).toEqual([1, 2, 3].map((step) => Number(second.version) + step));
	expect(new Set(concurrent.map((entry) => entry.refreshStartTimeEpoch)).size).toBe(3);
	expect(Number((await get("/monocle/api/refresh/status")).version)).toBe(Number(second.version) + 3);
});

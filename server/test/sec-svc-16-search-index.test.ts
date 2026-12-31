import { beforeAll, expect, test } from "bun:test";
import { call, prepareFixture } from "./sec-svc-16-helpers";

let f: Awaited<ReturnType<typeof prepareFixture>>;
beforeAll(async () => {
	f = await prepareFixture("index");
});

test("the search index does not reveal a foreign org's matches or their count", async () => {
	const res = await call(f.bob, "POST", "/fossantir/api/search-index/query", { query: `secretname${f.suffix}` });
	const body = (await res.json()) as { total: number; matches: Array<{ rid: string }> };
	expect(body.total).toBe(0);
	expect(body.matches).toEqual([]);
});

test("the owner still finds their resources", async () => {
	const res = await call(f.alice, "POST", "/fossantir/api/search-index/query", { query: "flights" });
	const body = (await res.json()) as { total: number; matches: Array<{ rid: string }> };
	expect(body.total).toBe(body.matches.length);
	expect(body.matches.some((m) => m.rid === "ri.foundry.main.dataset.flights")).toBe(true);
});

import { beforeAll, expect, test } from "bun:test";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import { call, prepareFixture } from "./sec-svc-16-helpers";

let f: Awaited<ReturnType<typeof prepareFixture>>;
beforeAll(async () => {
	f = await prepareFixture("proxy");
});

test("foundry-data-proxy query enforces row and column policies like the other read paths", async () => {
	attachPolicy(f.datasetA, "gps:view", { condition: { type: "true" }, columnPolicies: { secret: { type: "false" } } });
	try {
		const res = await call(f.alice, "POST", "/foundry-data-proxy/api/dataproxy/query", { datasetRid: f.datasetA });
		expect(res.status).toBe(403);
		expect((await res.text()).includes("hunter2")).toBe(false);
	} finally {
		clearPolicies(f.datasetA);
	}
});

test("foundry-data-proxy query still returns rows without a policy", async () => {
	const res = await call(f.alice, "POST", "/foundry-data-proxy/api/dataproxy/query", { datasetRid: f.datasetA });
	expect(res.status).toBe(200);
	expect(await res.text()).toContain("hunter2");
});

test("tableNamePattern does not open a catastrophic backtracking regex", async () => {
	const started = Date.now();
	const res = await call(f.bob, "GET", `/foundry-data-proxy/api/dataproxy/tables?tableNamePattern=${"%".repeat(24)}zz`);
	expect(res.status).toBe(200);
	expect(Date.now() - started).toBeLessThan(2000);
});

test("tableNamePattern still matches like a sql LIKE pattern", async () => {
	const wildcard = await call(f.alice, "GET", `/foundry-data-proxy/api/dataproxy/tables?tableNamePattern=secret%25${f.suffix.slice(-4)}`);
	expect(((await wildcard.json()) as Array<{ rid: string }>).some((t) => t.rid === f.datasetA)).toBe(true);
	const single = await call(f.alice, "GET", `/foundry-data-proxy/api/dataproxy/tables?tableNamePattern=secretnam_${f.suffix}`);
	expect(((await single.json()) as Array<{ rid: string }>).some((t) => t.rid === f.datasetA)).toBe(true);
	const miss = await call(f.alice, "GET", "/foundry-data-proxy/api/dataproxy/tables?tableNamePattern=nomatch%25zzq");
	expect(((await miss.json()) as unknown[]).length).toBe(0);
});

import { expect, test } from "bun:test";
import { resources } from "../lib/store";
import { flushStreams, reloadStreams } from "../lib/streams";
import catalog from "../services/foundry-stream-catalog";
import proxy from "../services/foundry-stream-proxy";

const call = async (service: typeof catalog | typeof proxy, method: string, path: string, body?: unknown) => {
 const url = new URL(`http://localhost${service.prefix}${path}`);
 const res = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => body });
 if (!res) throw new Error(`unhandled ${method} ${path}`);
 return res;
};

test("branch, view and transactional writes feed the same persistent partition log", async () => {
 const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const now = new Date().toISOString();
 resources.push({ rid, name: rid, type: "dataset", parent: "ri.compass.main.folder.datasets", createdBy: "test", createdAt: now, updatedAt: now } as (typeof resources)[number]);
 const created = await (await call(catalog, "POST", "/catalog/streams3", { datasetRid: rid })).json();
 const view = `/streams/${rid}/views/${created.viewRid}`;
 expect((await call(proxy, "POST", `/streams/${rid}/branches/master/json`, [{ value: { n: 1 } }])).status).toBe(204);
 expect((await call(proxy, "POST", `/streams/${rid}/views/${created.viewRid}/json`, [{ n: 2 }])).status).toBe(204);
 expect((await call(proxy, "POST", `/transactional/streams/${rid}/views/${created.viewRid}/json`, { transactionId: "tx-one", checkpointId: 2, records: [{ n: 3 }] })).status).toBe(204);
 const result = await (await call(proxy, "GET", `/streams/${rid}/views/${created.viewRid}/partition/0/recordsV2?startOffset=1`)).json();
 expect(result.records).toEqual([{ offset: 1, value: { n: 2 } }, { offset: 2, value: { n: 3 } }]);
 expect(result.nextOffset).toBe(3);
 expect(await (await call(proxy, "GET", `/transactional/streams/${rid}/views/${created.viewRid}/metadata/0`)).json()).toEqual({ partitionId: 0, startOffset: 0, endOffset: 3 });
 expect(await (await call(proxy, "GET", `/transactional/streams/${rid}/views/${created.viewRid}/offsets/end`)).json()).toEqual({ 0: 3 });
 const hanging = await (await call(catalog, "GET", `/catalog/streams/views/${created.viewRid}/transactions/hanging`)).json();
 expect(hanging.hangingTransactions[0].transactionId).toBe("tx-one");
 await flushStreams();
 await reloadStreams();
 expect((await (await call(proxy, "GET", `${view}/partition/0/recordsV2`)).json()).records.map((r: { value: { n: number } }) => r.value.n)).toEqual([1, 2, 3]);
 expect(await (await call(proxy, "GET", `/transactional${view}/offsets/end`)).json()).toEqual({ 0: 3 });
 expect((await call(proxy, "GET", `${view}/partition/9/recordsV2`)).status).toBe(400);
});

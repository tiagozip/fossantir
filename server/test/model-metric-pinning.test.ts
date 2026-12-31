import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(`http://localhost/foundry-ml/api${path}`);
 const request = new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) });
 const response = await dispatch(request, url, url.pathname);
 if (!response) throw new Error(`Unhandled ${method} ${url.pathname}`);
 return response;
};
const target = `tab-${crypto.randomUUID()}`;
const charts = `/metrics/v1/pin/${target}/charts`;
const metrics = `/metrics/v2/pin/${target}/metrics`;

test("chart pins can be created, updated, replaced and deleted independently per target", async () => {
 const spec = { type: "v1", v1: { xAxis: "epoch", yAxis: "loss" } };
 const created = await (await call("POST", charts, spec)).json();
 expect(created.spec).toEqual(spec);
 expect(await (await call("GET", charts)).json()).toEqual([created]);
 expect((await call("PUT", `/metrics/v1/pin/${target}/charts/${created.uuid}`, { type: "v1", v1: { yAxis: "accuracy" } })).status).toBe(204);
 expect((await (await call("GET", charts)).json())[0].spec.v1.yAxis).toBe("accuracy");
 expect((await call("DELETE", `/metrics/v1/pin/${target}/charts/${created.uuid}`)).status).toBe(204);
 expect(await (await call("GET", charts)).json()).toEqual([]);
 expect(await (await call("GET", `/metrics/v1/pin/other-${target}/charts`)).json()).toEqual([]);
 expect((await call("PUT", charts, [spec, { type: "v1", v1: { yAxis: "precision" } }])).status).toBe(204);
 const replaced = await (await call("GET", charts)).json();
 expect(replaced.map((entry: { spec: unknown }) => entry.spec)).toEqual([spec, { type: "v1", v1: { yAxis: "precision" } }]);
 expect(replaced.every((entry: { uuid: string }) => entry.uuid !== created.uuid)).toBe(true);
 expect(await (await call("GET", `/metrics/v1/pin/other-${target}/charts`)).json()).toEqual([]);
 expect((await call("PUT", charts, {})).status).toBe(400);
 const persisted = await kvGet<{ charts: unknown[] }>("model-metric-pinning", target);
 expect(persisted?.charts).toHaveLength(2);
 const beforeInvalid = await (await call("GET", charts)).json();
 expect((await call("PUT", `/metrics/v1/pin/${target}/charts/${beforeInvalid[0].uuid}`, [])).status).toBe(400);
 expect(await (await call("GET", charts)).json()).toEqual(beforeInvalid);
 expect((await call("PUT", charts, [null])).status).toBe(400);
 expect(await (await call("GET", charts)).json()).toEqual(beforeInvalid);
});

test("metric pins deduplicate by subset, metric and type and replace atomically", async () => {
 const metric = { subsetUuid: "all", metric: "loss", metricType: "NUMERIC" };
 expect((await call("POST", metrics, metric)).status).toBe(204);
 await call("POST", metrics, metric);
 expect(await (await call("GET", `/metrics/v1/pin/${target}/metrics`)).json()).toEqual([metric]);
 const replacement = [{ ...metric, metric: "precision" }, { ...metric, metric: "accuracy" }];
 expect((await call("PUT", metrics, replacement)).status).toBe(204);
 expect(await (await call("GET", `/metrics/v1/pin/${target}/metrics`)).json()).toEqual(replacement);
 expect((await call("DELETE", metrics, replacement[0])).status).toBe(204);
 expect(await (await call("GET", `/metrics/v1/pin/${target}/metrics`)).json()).toEqual([{ ...metric, metric: "accuracy" }]);
 expect((await call("POST", metrics, { metric: "invalid" })).status).toBe(400);
 expect((await call("PUT", metrics, [metric, { metric: "invalid" }])).status).toBe(400);
 expect((await call("DELETE", metrics, { metric: "invalid" })).status).toBe(400);
 expect(await (await call("GET", `/metrics/v1/pin/${target}/metrics`)).json()).toEqual([{ ...metric, metric: "accuracy" }]);
 expect((await call("DELETE", metrics, { ...metric, metric: "accuracy" })).status).toBe(204);
 expect(await (await call("GET", `/metrics/v1/pin/${target}/metrics`)).json()).toEqual([]);
 expect((await (await call("GET", charts)).json())).toHaveLength(2);
});

test("concurrent pins preserve all writes and replacements retain chart identities", async () => {
 const resource = `concurrent-${crypto.randomUUID()}`;
 const chartPath = `/metrics/v1/pin/${resource}/charts`;
 const metricPath = `/metrics/v2/pin/${resource}/metrics`;
 const spec = { type: "v1", v1: { yAxis: "loss" } };
 const metric = { subsetUuid: "all", metric: "loss", metricType: "NUMERIC" };
 const responses = await Promise.all([
  call("POST", chartPath, spec),
  call("POST", chartPath, { type: "v1", v1: { yAxis: "accuracy" } }),
  call("POST", metricPath, metric),
  call("POST", metricPath, { ...metric, metricType: "IMAGE" }),
 ]);
 expect(responses.map((response) => response.status)).toEqual([200, 200, 204, 204]);
 const pinned = await (await call("GET", chartPath)).json();
 expect(pinned).toHaveLength(2);
 expect(new Set(pinned.map((item: { uuid: string }) => item.uuid)).size).toBe(2);
 expect((await call("PUT", chartPath, pinned.slice().reverse())).status).toBe(204);
 expect(await (await call("GET", chartPath)).json()).toEqual(pinned.slice().reverse());
 for (const invalid of [[pinned[0], pinned[0]], [{ uuid: 3, spec }], [{ uuid: "malformed", spec: [] }], [{ uuid: "missing-spec" }]]) {
  expect((await call("PUT", chartPath, invalid)).status).toBe(400);
  expect(await (await call("GET", chartPath)).json()).toEqual(pinned.slice().reverse());
 }
 const pinnedMetrics = await (await call("GET", `/metrics/v1/pin/${resource}/metrics`)).json();
 expect(pinnedMetrics).toHaveLength(2);
 expect((await call("DELETE", metricPath, metric)).status).toBe(204);
 expect(await (await call("GET", `/metrics/v1/pin/${resource}/metrics`)).json()).toEqual([{ ...metric, metricType: "IMAGE" }]);
 expect((await call("DELETE", `/metrics/v1/pin/${resource}/charts/missing`)).status).toBe(404);
 expect(await (await call("GET", chartPath)).json()).toEqual(pinned.slice().reverse());
});

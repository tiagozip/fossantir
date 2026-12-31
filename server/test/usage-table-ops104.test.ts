import { expect, test } from "bun:test";
import { migrate, kvSet } from "../db";
import type { Ctx } from "../router";

await migrate();
const usage = (await import("../services/usage-aggregator")).default;
const get = async (path: string) => {
 const url = new URL(`http://localhost/usage-aggregator/api${path}`);
 const response = await usage.handle({method: "GET", path: url.pathname, url, req: new Request(url), body: async () => ({})} as Ctx);
 expect(response?.status).toBe(200);
 return response?.json();
};

test("usage table metadata and models follow scoped billing configuration", async () => {
 const id = `ri.billing.enrollment.${crypto.randomUUID()}`;
 const project = `ri.billing.project.${crypto.randomUUID()}`;
 const metadata = {invoiceConfiguration: {currency: "EUR"}, invoiceConfig: {}, invoicedDimensions: ["FOUNDRY_STORAGE"], startInclusive: "2025-01-01T00:00:00.000Z", endExclusive: "2027-01-01T00:00:00.000Z", lastUpdated: "2026-01-03T00:00:00.000Z"};
 await kvSet("usage-aggregator:billing-metadata", id, metadata);
 await kvSet("usage-aggregator:billing-metadata", `project:${project}`, {...metadata, invoicedDimensions: ["FOUNDRY_COMPUTE"]});
 expect(await get(`/usage/table/metadata/${id}`)).toEqual({invoicedDimensions: ["FOUNDRY_STORAGE"], lastUpdated: metadata.lastUpdated});
 expect((await get(`/usage/table/model/${id}`)).invoicedDimensions).toEqual(["FOUNDRY_STORAGE"]);
 expect((await get(`/usage/table/model/project/${project}`)).invoicedDimensions).toEqual(["FOUNDRY_COMPUTE"]);
});

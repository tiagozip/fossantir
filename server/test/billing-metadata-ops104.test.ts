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
const metadata = {
 invoiceConfiguration: {currency: "EUR"},
 invoiceConfig: {currencyConfig: {type: "ubp", ubp: {currency: "EUR"}}},
 invoicedDimensions: ["FOUNDRY_STORAGE"],
 startInclusive: "2025-01-01T00:00:00.000Z",
 endExclusive: "2027-01-01T00:00:00.000Z",
 lastUpdated: "2026-01-03T00:00:00.000Z",
};

test("billing metadata operations select stored enrollment and project eras", async () => {
 const id = `ri.billing.enrollment.${crypto.randomUUID()}`;
 const project = `ri.billing.project.${crypto.randomUUID()}`;
 await kvSet("usage-aggregator:billing-metadata", id, metadata);
 await kvSet("usage-aggregator:billing-metadata", `project:${project}`, {...metadata, invoicedDimensions: ["FOUNDRY_COMPUTE"]});
 expect(await get(`/billing-metadata/enrollment/${id}`)).toMatchObject({invoiceConfiguration: {currency: "EUR"}});
 expect(await get(`/billing-metadata/enrollment/${id}/era/currency`)).toEqual({eras: [{startInclusive: metadata.startInclusive, endExclusive: metadata.endExclusive, value: "EUR"}]});
 expect((await get(`/billing-metadata/enrollment/${id}/era/invoiced-dimension`)).eras[0].value).toEqual(["FOUNDRY_STORAGE"]);
 expect(await get(`/billing-metadata/enrollment/${id}/era/invoiced-dimension/v2`)).toEqual([{startDateInclusive: "2025-01-01", endDateInclusive: "2026-12-31", invoicedDimensions: [{invoicedDimensionId: "FOUNDRY_STORAGE", unit: "GB_MONTHS"}]}]);
 expect((await get(`/billing-metadata/project/${project}/era/invoiced-dimension`)).eras[0].value).toEqual(["FOUNDRY_COMPUTE"]);
 expect(await get(`/billing-metadata/project/${project}/era/invoiced-dimension/v2`)).toEqual([{startDateInclusive: "2025-01-01", endDateInclusive: "2026-12-31", invoicedDimensions: [{invoicedDimensionId: "FOUNDRY_COMPUTE", unit: "COMPUTE_SECONDS"}]}]);
 expect(await get(`/billing-metadata/enrollment/all/${id}`)).toEqual([{enrollmentRid: id, invoiceConfiguration: {currency: "EUR"}}]);
 expect(await get(`/billing-metadata/enrollment/lastUpdated/${id}`)).toBe(metadata.lastUpdated);
});

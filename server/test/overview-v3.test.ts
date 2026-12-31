import { expect, test } from "bun:test";
import { migrate } from "../db";

await migrate();
const service = (await import("../services/data-health")).default;
const call = async (path: string, input: unknown) => {
 const url = new URL(`http://localhost/data-health/api${path}`);
 const response = await service.handle({req: new Request(url, {method: "POST"}), url, path: url.pathname, method: "POST", body: async () => input});
 expect(response?.status).toBe(200);
 return response?.json();
};
type Report = { check: { checkRid: string; datasetRid: string; checkName: string } };
test("overview filter selects matching checks and paginates", async () => {
 const all = await call("/overview/v3/filter", {filter: {}});
 const [first] = Object.values<Report>(all.reports);
 const check = first.check;
 const selected = await call("/overview/v3/filter", {filter: {datasetRids: [check.datasetRid], checkNames: [check.checkName]}});
 expect(selected.reports[check.checkRid] !== undefined).toBe(true);
 expect(Object.values<Report>(selected.reports).every((r) => r.check.datasetRid === check.datasetRid && r.check.checkName === check.checkName)).toBe(true);
 expect((await call("/overview/v3/filter", {filter: {datasetRids: ["missing-resource"]}})).reports).toEqual({});
 expect(Object.keys((await call("/overview/v3/filter?pageSize=1", {filter: {}})).reports)).toHaveLength(1);
});

import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";

await migrate();
const service = (await import("../services/control-panel")).default;
const call = async (method: string, path: string, input?: unknown) => {
 const url = new URL(`http://localhost${service.prefix}${path}`);
 const response = await service.handle({ req: new Request(url, {method}), url, path: url.pathname, method, body: async () => input });
 expect(response?.status).toBe(200);
 return response?.json();
};

for (const kind of ["groups", "users"]) test(`persists isolated provider ${kind} rules and deletes them`, async () => {
 const provider = crypto.randomUUID();
 const path = `/organization-triaging/providers/${provider}/${kind}`;
 const rules = {rules: [{organizationRid: "ri.multipass.main.organization.test", attributeValue: "engineering"}], fallbackOrganization: "ri.multipass.main.organization.fallback"};
 await call("PUT", path, rules);
 expect(await call("GET", path)).toEqual(rules);
 expect(await call("GET", `/organization-triaging/providers/other/${kind}`)).toBeNull();
 const stored = await kvGet<{entries: [string, unknown][]}>("control-panel", "triage-rules");
 expect(stored?.entries).toContainEqual([`${provider}/${kind}`, rules]);
 await call("DELETE", path);
 expect(await call("GET", path)).toBeNull();
 expect((await kvGet<{entries: [string, unknown][]}>("control-panel", "triage-rules"))?.entries.some(([key]) => key === `${provider}/${kind}`)).toBe(false);
});

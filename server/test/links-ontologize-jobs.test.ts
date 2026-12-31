import { expect, test } from "bun:test";
import service from "../services/links-ontologize-jobs";

const call = async (method: string, path: string, value: unknown = {}) => {
 const url = new URL(`http://localhost/ai-fde/api${path}`);
 const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
 if (!response) throw new Error(`Unhandled ${method} ${path}`);
 return response;
};

test("link jobs persist, filter by import, update and delete across both read APIs", async () => {
 const importRid = `import-${crypto.randomUUID()}`;
 const input = { importRid, projectRid: "project-1", parentObjectTypeUri: "parent", childObjectTypeUri: "child", linkTypeUri: "contains", sparkProfiles: ["small"], dsrLoadLevels: ["ALL"] };
 const created = await call("POST", "/ontologize/links", input);
 expect(created.status).toBe(200);
 const job = await created.json();
 expect(job.importRid).toBe(importRid);
 expect(job.ontologizeJobRid).toBe(job.id);
 const other = await (await call("POST", "/ontologize/links", { ...input, importRid: `${importRid}-other` })).json();
 for (const path of [`/ontologize/links/${importRid}/all`, `/ontologize/links/v2/${importRid}/all`]) {
  const response = await call("GET", path);
  expect(response.status).toBe(200);
  expect((await response.json()).jobs.map((entry: { id: string }) => entry.id)).toEqual([job.id]);
 }
 const update = await call("PUT", `/ontologize/links/${job.id}/update-links-job`, { sparkProfiles: ["large"], manuallyEnteredDataFilter: "active" });
 expect(update.status).toBe(200);
 expect((await update.json()).sparkProfiles).toEqual(["large"]);
 for (const path of [`/ontologize/links/${job.id}`, `/ontologize/links/v2/${job.id}`]) {
  const response = await call("GET", path);
  expect(response.status).toBe(200);
  const stored = await response.json();
  expect(stored.manuallyEnteredDataFilter).toBe("active");
  expect(stored.parentObjectTypeUri).toBe("parent");
 }
 expect((await call("DELETE", `/ontologize/links/${job.id}`)).status).toBe(200);
 expect((await call("GET", `/ontologize/links/${job.id}`)).status).toBe(404);
 expect((await (await call("GET", `/ontologize/links/v2/${importRid}/all`)).json()).jobs).toEqual([]);
 await call("DELETE", `/ontologize/links/${other.id}`);
 expect((await call("POST", "/ontologize/links", {})).status).toBe(400);
});

import { expect, test } from "bun:test";
import { kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import "../lib/code-seed";
import svc from "../services/code-local-dev-access";

const call = async (path: string) => {
 const url = new URL(`http://localhost/code/api/local-dev-access${path}`);
 const response = await svc.handle({ url, path: url.pathname, method: "GET", req: new Request(url), body: async () => ({}) });
 expect(response?.status).toBe(200);
 return response?.json();
};

test("local development gates read policy, repository existence and supported extension versions", async () => {
 const repo = "ri.stemma.main.repository.demo-transforms";
 const key = `user:${currentUser().id}`;
 await kvSet("local-dev-access", key, { enabled: true, mcpEnabled: true, allowDataAccess: false });
 try {
  for (const path of [`/refresh-token/${repo}`, `/preview/${repo}`, `/extension/${repo}?version=0.24.0`, "/palantir-mcp", "/palantir-mcp/v2"]) {
   expect((await call(path)).type).toBe("allowed");
  }
  expect((await call("/palantir-mcp/v2")).allowed.allowDataAccess).toBe(false);
  expect((await call(`/extension/${repo}?version=0.1.0`)).type).toBe("denied");
  expect((await call("/preview/missing")).denied.reason).toBe("REPOSITORY_NOT_FOUND");
  await kvSet("local-dev-access", key, { enabled: false });
  for (const path of [`/refresh-token/${repo}`, `/preview/${repo}`, `/extension/${repo}?version=0.24.0`, "/palantir-mcp", "/palantir-mcp/v2"]) {
   expect((await call(path)).type).toBe("denied");
  }
 } finally {
  await kvSet("local-dev-access", key, {});
 }
});

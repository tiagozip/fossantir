import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (method: string, path: string, body?: unknown) => {
  const url = new URL(`http://localhost${path.startsWith("/marketplace/api") ? "" : "/marketplace/api"}${path}`);
  const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
  if (!response) throw Error(`unhandled ${method} ${path}`);
  return { status: response.status, value: await response.json() };
};

test("draft group versions, filtering, status transitions and deletion", async () => {
  const marketplaceRid = `market-${crypto.randomUUID()}`;
  const created = await call("POST", "/marketplace/api/draft-groups", { marketplaceRid, versionIds: ["v1"] });
  expect(created.status).toBe(200);
  const rid = created.value.rid;
  expect((await call("GET", `/draft-groups/${rid}`)).value.versionIds).toEqual(["v1"]);
  expect((await call("GET", `/marketplace/api/draft-groups?marketplaceRid=${marketplaceRid}`)).value.draftGroups.map((group: { rid: string }) => group.rid)).toContain(rid);
  expect((await call("GET", `/draft-groups?marketplaceRid=${marketplaceRid}&limit=1`)).value.draftGroups).toHaveLength(1);
  expect((await call("GET", `/draft-groups?marketplaceRid=${marketplaceRid}&pageToken=1`)).value.draftGroups).toEqual([]);
  expect((await call("GET", "/draft-groups?marketplaceRid=other")).value.draftGroups).toEqual([]);
  await userContext.run({ ...fallbackUser, id: `other-${crypto.randomUUID()}` }, async () => {
    expect((await call("GET", `/draft-groups?marketplaceRid=${marketplaceRid}`)).value.draftGroups).toEqual([]);
    expect((await call("GET", `/draft-groups/${rid}`)).status).toBe(404);
    expect((await call("DELETE", `/draft-groups/${rid}`)).status).toBe(404);
  });
  expect((await call("GET", "/draft-groups?limit=0")).status).toBe(400);
  expect((await call("POST", "/draft-groups", { marketplaceRid: "", versionIds: [] })).status).toBe(400);
  expect((await call("POST", `/draft-groups/${rid}/add-versions`, { versionIds: [42] })).status).toBe(400);
  expect((await call("POST", `/draft-groups/${rid}/add-versions`, { versionIds: ["v2", "v1"] })).value.versionIds).toEqual(["v1", "v2"]);
  await Promise.all([
    call("POST", `/draft-groups/${rid}/add-versions`, { versionIds: ["concurrent-a"] }),
    call("POST", `/draft-groups/${rid}/add-versions`, { versionIds: ["concurrent-b"] }),
  ]);
  expect((await call("GET", `/draft-groups/${rid}`)).value.versionIds).toEqual(expect.arrayContaining(["v1", "v2", "concurrent-a", "concurrent-b"]));
  await call("POST", `/draft-groups/${rid}/remove-versions`, { versionIds: ["concurrent-a", "concurrent-b"] });
  expect((await call("POST", `/draft-groups/${rid}/remove-versions`, { versionIds: ["v1"] })).value.versionIds).toEqual(["v2"]);
  expect((await call("PUT", `/draft-groups/${rid}/versions`, { versions: ["v3", "v4"] })).value.versionIds).toEqual(["v3", "v4"]);
  expect((await call("POST", `/draft-groups/${rid}/remove-versions-v2`, { versionIds: ["v4"] })).value.versionIds).toEqual(["v3"]);
  expect((await call("POST", `/draft-groups/${rid}/finalize`, { pendingActions: ["publish"] })).value.status).toBe("FINALIZED");
  expect((await call("GET", `/draft-groups/${rid}/status`)).value.pendingActions).toEqual(["publish"]);
  expect((await call("POST", `/draft-groups/${rid}/pending-actions/clear`, {})).value.pendingActions).toEqual([]);
  expect((await call("POST", `/draft-groups/${rid}/finalize/cancel`, {})).value.status).toBe("DRAFT");
  expect(await kvGet("marketplace-draft-groups", rid)).toMatchObject({ versionIds: ["v3"], status: "DRAFT", pendingActions: [] });
  expect((await call("DELETE", `/draft-groups/${rid}`)).status).toBe(200);
  expect(await kvGet("marketplace-draft-groups", rid)).toBeUndefined();
  expect((await call("DELETE", `/draft-groups/${rid}`)).status).toBe(404);
  expect((await call("GET", `/draft-groups/${rid}`)).status).toBe(404);
  expect((await call("GET", `/draft-groups/${rid}/status`)).status).toBe(404);
  expect((await call("POST", `/draft-groups/${rid}/finalize`, {})).status).toBe(404);
});

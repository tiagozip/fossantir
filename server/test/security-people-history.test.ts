import { expect, test } from "bun:test";
import { pg } from "../db";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import people, { favoritesByUser, viewedResources } from "../services/people";

const owner: CurrentUser = { id: crypto.randomUUID(), username: "owner", displayName: "Owner", email: "owner@example.com", isAdmin: false };
const attacker: CurrentUser = { ...owner, id: crypto.randomUUID(), username: "attacker", roles: ["organization-user-administrator"], tokenId: crypto.randomUUID() };
const rid = resources.find((r) => r.type === "dataset")!.rid;
const call = (user: CurrentUser, rest: string, payload: unknown = {}) => userContext.run(user, async () => {
 const url = new URL(`http://localhost/people/api${rest}`);
 const response = await people.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => payload });
 if (!response) throw new Error("unhandled request");
 return response;
});

test("personal view endpoints use the caller's history rather than the global cache", async () => {
 viewedResources.set(rid, "2026-01-01T00:00:00.000Z");
 await pg`insert into people_resource_views (resource_rid, user_id) values (${rid}, ${owner.id})`;
 for (const path of ["get-recently-viewed-resources", "get-last-viewed-timestamps", "get-resource-view-counts", "get-resource-kind-view-counts"]) {
  const response = await call(attacker, `/personal/${path}`, { resourceRids: [rid] });
  const data = await response.json();
  if (path === "get-recently-viewed-resources") expect(data.recentlyViewedResources).toEqual([]);
  if (path === "get-last-viewed-timestamps") expect(data.lastViewedTimestamps).toEqual({});
  if (path === "get-resource-view-counts") expect(data.resourceViewCounts[rid]).toBe(0);
  if (path === "get-resource-kind-view-counts") expect(data.resourceKindViewCounts).toEqual({});
 }
 const own = await (await call(owner, "/personal/get-last-viewed-timestamps", { resourceRids: [rid] })).json();
 expect(own.lastViewedTimestamps[rid]).toBeString();
});

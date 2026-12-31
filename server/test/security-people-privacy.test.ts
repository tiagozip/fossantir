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

test("personal favorites cannot be read or changed for another user", async () => {
 favoritesByUser.set(owner.id, [rid]);
 for (const path of ["get-favorites", "get-favorites-by-formula", "get-favorites-by-resources", "insert-favorite", "delete-favorite", "insert-favorites", "delete-favorites"]) {
  const response = await call(attacker, `/personal/${path}`, { userId: owner.id, resourceRid: rid, resourceRids: [rid] });
  expect(response.status).toBe(403);
  expect(favoritesByUser.get(owner.id)).toEqual([rid]);
 }
 expect((await call(owner, "/personal/get-favorites", { userId: owner.id })).status).toBe(200);
 expect((await call(attacker, "/personal/insert-favorite", { resourceRid: rid })).status).toBe(204);
 expect(favoritesByUser.get(attacker.id)).toContain(rid);
});


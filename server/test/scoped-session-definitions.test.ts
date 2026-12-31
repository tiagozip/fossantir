import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { userContext, fallbackUser } from "../lib/current-user";
import { org } from "../lib/store";
import multipass from "../services/multipass";

const request = async (path: string, method = "GET", payload: unknown = {}) => {
 const url = new URL(`http://localhost/multipass/api${path}`);
 const response = await multipass.handle({req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload});
 if (!response) throw new Error(`Unhandled ${method} ${path}`);
 return response;
};

test("scoped definitions are persisted, updated, listed by organization, selected and deleted", async () => {
 const response = await request("/sessions/definitions", "POST", {displayName: "Scope one", organizationRid: org.rid, markingIds: ["mark-a"], groupIds: ["group-a"]});
 expect(response.status).toBe(200);
 const created = await response.json();
 expect(created).toMatchObject({ displayName: "Scope one", organizationRid: org.rid, groupIds: ["group-a"], markingIds: ["mark-a"] });
 expect(created.id).toBeTruthy();
 const id = created.id;
 expect((await userContext.run({...fallbackUser, isAdmin: false}, () => request(`/sessions/definitions/${id}`, "PUT", {displayName: "Forbidden"}))).status).toBe(403);
 expect((await (await request(`/sessions/definitions/organizations/${org.rid}`)).json()).find((v: { id: string }) => v.id === id).displayName).toBe("Scope one");
 expect((await (await request(`/sessions/definitions/organizations/${org.rid}`)).json()).some((v: { id: string }) => v.id === id)).toBe(true);
 expect(await (await request("/sessions/definitions/organizations/other")).json()).toEqual([]);
 const updated = await (await request(`/sessions/definitions/${id}`, "PUT", {displayName: "Scope updated", markingIds: ["mark-b"]})).json();
 expect(updated).toMatchObject({ id, displayName: "Scope updated", organizationRid: org.rid, groupIds: ["group-a"], markingIds: ["mark-b"] });
 expect(await kvGet("scoped-session-definition", id)).toEqual(updated);
 expect((await (await request("/sessions/selection")).json()).scopedSessionDefinitions.some((v: { id: string }) => v.id === id)).toBe(true);
 expect((await request("/sessions/selection", "POST", { type: "unscoped", unscoped: {} })).status).toBe(200);
 expect((await (await request("/sessions/selection/v2")).json()).type).toBe("unscoped");
 expect((await request("/sessions/selection", "POST", { type: "definition", definition: { scopedSessionDefinitionId: id } })).status).toBe(200);
 expect((await (await request("/sessions/selection/v2")).json()).definition.scopedSessionDefinitionId).toBe(id);
 expect((await (await request("/sessions/definitions/current")).json()).definition.scopedSessionDefinition.markingIds).toEqual(["mark-b"]);
 expect((await (await request("/sessions/definitions/me")).json()).id).toBe(id);
 expect((await userContext.run({...fallbackUser, isAdmin: false}, () => request(`/sessions/definitions/${id}`, "DELETE"))).status).toBe(403);
 expect((await request(`/sessions/definitions/${id}`, "DELETE")).status).toBe(204);
 expect(await kvGet("scoped-session-definition", id)).toBeUndefined();
 expect((await (await request("/sessions/definitions/current")).json()).type).toBe("notFound");
 expect((await request(`/sessions/definitions/${id}`, "DELETE")).status).toBe(404);
 expect((await request("/sessions/selection", "POST", { type: "definition", definition: { scopedSessionDefinitionId: id } })).status).toBe(404);
 expect((await request("/sessions/selection", "POST", { type: "unscoped", unscoped: {} })).status).toBe(200);
 expect((await (await request("/sessions/selection/v2")).json()).type).toBe("unscoped");
});

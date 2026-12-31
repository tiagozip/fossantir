import { afterAll, expect, test } from "bun:test";
import { userContext, type CurrentUser } from "../lib/current-user";
import clients, { outboundAppsRegistry } from "../services/oauth2-clients";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const owner: CurrentUser = { id: crypto.randomUUID(), username: "owner", displayName: "Owner", email: "owner@example.test", isAdmin: true };
const attacker: CurrentUser = { id: crypto.randomUUID(), username: "attacker", displayName: "Attacker", email: "attacker@example.test", isAdmin: false, roles: [] };
const received: string[] = [];
const idp = Bun.serve({ port: 0, async fetch(req) {
 received.push(req.url);
 const form = new URLSearchParams(await req.text());
 return Response.json({ access_token: `secret-${form.get("code")}`, token_type: "Bearer" });
} });
afterAll(() => idp.stop(true));
const call = async (user: CurrentUser, path: string, method = "GET", data: unknown = {}) => userContext.run(user, async () => {
 const url = new URL(`http://localhost${path}`);
 const result = await clients.handle({ path, method, url, req: new Request(url, { method }), body: async () => data });
 if (!result) throw new Error(`Unhandled ${path}`);
 return result;
});

test("ordinary users cannot configure outbound oauth endpoints or overwrite another user's grant", async () => {
 const create = "/oauth2-clients/api/clients";
 const client = await (await call(owner, create, "POST", { name: "approved", tokenEndpoint: `http://localhost:${idp.port}/token` })).json();
 expect((await call(attacker, create, "POST", { name: "attacker", tokenEndpoint: `http://localhost:${idp.port}/token` })).status).toBe(403);
 expect((await call(attacker, `${create}/${client.id}`, "PUT", { name: "hijacked" })).status).toBe(403);
 expect((await call(attacker, `${create}/${client.id}`, "DELETE")).status).toBe(403);
});

test("a user cannot authorize or read or revoke another user's grant", async () => {
 const create = "/oauth2-clients/api/clients";
 const client = await (await call(owner, create, "POST", { name: "approved grant", tokenEndpoint: `http://localhost:${idp.port}/token` })).json();
 const session = await (await call(owner, `${create}/${client.id}/sessions`, "POST")).json();
 const authorization = `/oauth2-clients/api/v0/clients/${client.id}/sessions/${session.sessionId}/authorization`;
 expect((await call(attacker, authorization, "PUT", { authorizationCode: "stolen" })).status).toBe(403);
 expect(received).toEqual([]);
 const webhook = `/oauth2-clients/api/v0/clients/${client.id}/user/${owner.id}/webhook/test/token`;
 expect((await call(attacker, webhook)).status).toBe(403);
 expect((await call(owner, authorization, "PUT", { authorizationCode: "owner" })).status).toBe(204);
 expect((await call(attacker, webhook)).status).toBe(403);
 expect((await (await call(owner, webhook)).json()).accessToken).toBe("secret-owner");
 expect((await call(attacker, `/oauth2-clients/api/v0/clients/${client.id}/user/${owner.id}/invalidateToken`, "PUT")).status).toBe(403);
 expect((await (await call(owner, webhook)).json()).accessToken).toBe("secret-owner");
});

test("an ordinary user cannot wipe every user's grants through the outbound apps registry", async () => {
 const create = "/oauth2-clients/api/clients";
 const client = await (await call(owner, create, "POST", { name: "registry grant", tokenEndpoint: `http://localhost:${idp.port}/token` })).json();
 const session = await (await call(owner, `${create}/${client.id}/sessions`, "POST")).json();
 const authorization = `/oauth2-clients/api/v0/clients/${client.id}/sessions/${session.sessionId}/authorization`;
 expect((await call(owner, authorization, "PUT", { authorizationCode: "keep" })).status).toBe(204);
 const webhook = `/oauth2-clients/api/v0/clients/${client.id}/user/${owner.id}/webhook/test/token`;
 const wipe = async (user: CurrentUser) => userContext.run(user, async () => {
  const path = `/ai-fde/api/v1/outbound-apps/registry/oauth2-apps/${client.rid}/data`;
  const url = new URL(`http://localhost${path}`);
  return (await outboundAppsRegistry.handle({ path, method: "DELETE", url, req: new Request(url, { method: "DELETE" }), body: async () => ({}) }))!;
 });
 expect((await wipe(attacker)).status).toBe(403);
 expect((await (await call(owner, webhook)).json()).accessToken).toBe("secret-keep");
 expect((await wipe(owner)).status).toBe(200);
 expect((await call(owner, webhook)).status).toBe(403);
});

import { afterAll, expect, test } from "bun:test";
import { getCredential } from "../lib/credentials";
import { me } from "../lib/store";
import tokens from "../services/oauth2-client-tokens";
import clients from "../services/oauth2-clients";
import type { Service } from "../router";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const idp = Bun.serve({ port: 0, async fetch(req) {
	const form = new URLSearchParams(await req.text());
	return Response.json({ access_token: `access-${form.get("code")}`, token_type: "Bearer", expires_in: 3600 });
} });
afterAll(() => idp.stop(true));

const call = async (service: Service, path: string, method = "GET", data: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({ path, method, url, req: new Request(url, { method }), body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("ai-fde token operations reuse encrypted oauth grants and reflect reauthorization", async () => {
	const client = await (await call(clients, "/oauth2-clients/api/clients", "POST", { name: "token test", tokenEndpoint: `http://localhost:${idp.port}/token`, externalClientId: "test" })).json();
	const authorization = `/ai-fde/api/v0/clients/${client.rid}/authorization`;
	const webhook = `/ai-fde/api/v0/clients/${client.rid}/user/${me.id}/webhook/ri.webhooks.main.webhook.test/token`;
	expect((await call(tokens, webhook)).status).toBe(403);
	expect((await call(tokens, authorization, "PUT", { authorizationCode: "first" })).status).toBe(204);
	expect((await (await call(tokens, webhook)).json()).accessToken).toBe("access-first");
	expect(getCredential<{ accessToken: string }>("oauth2-grant", `${client.id}:${me.id}`)?.accessToken).toBe("access-first");
	expect((await call(tokens, authorization, "PUT", { authorizationCode: "second" })).status).toBe(204);
	expect((await (await call(tokens, webhook)).json()).accessToken).toBe("access-second");
	expect((await call(tokens, `/ai-fde/api/v0/clients/${client.rid}/user/another-user/webhook/test/token`)).status).toBe(403);
});

import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let session = { cookie: "", jwt: "" };
const redirectUri = "http://localhost:6303/callback";
const verifier = "a-long-enough-code-verifier-for-the-pkce-check-1234567890";
const challenge = createHash("sha256").update(verifier).digest("base64url");

beforeAll(async () => {
	server = await startServer("fossantir_test_token_scope", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "token scope password",
	});
	session = await login(server.origin, "admin", "token scope password");
}, 180_000);

afterAll(() => server.stop());

const scopedToken = async (scope: string) => {
	const created = await fetch(
		`${server.origin}/third-party-application-service/api/applications/ri.third-party-applications.main.application.scope/clients`,
		{
			method: "POST",
			headers: { "content-type": "application/json", cookie: session.cookie, origin: server.origin },
			body: JSON.stringify({ name: "scope app", redirectUris: [redirectUri], grantTypes: ["AUTHORIZATION_CODE"] }),
		},
	);
	const { clientId } = (await created.json()) as { clientId: string };
	const params = new URLSearchParams({
		client_id: clientId,
		response_type: "code",
		redirect_uri: redirectUri,
		code_challenge: challenge,
		code_challenge_method: "S256",
		scope,
		decision: "allow",
	});
	const approved = await fetch(`${server.origin}/multipass/api/oauth2/authorize`, {
		method: "POST",
		redirect: "manual",
		headers: { cookie: session.cookie, origin: server.origin, "content-type": "application/x-www-form-urlencoded" },
		body: params,
	});
	const code = new URL(approved.headers.get("location") ?? "").searchParams.get("code") ?? "";
	const exchanged = await fetch(`${server.origin}/multipass/api/oauth2/token`, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "authorization_code",
			client_id: clientId,
			code,
			redirect_uri: redirectUri,
			code_verifier: verifier,
		}),
	});
	return ((await exchanged.json()) as { access_token: string }).access_token;
};

test("an oauth2 token limited to ontology reads cannot reach git, mcp or other short-circuited routes", async () => {
	const token = await scopedToken("api:use-ontologies-read");
	expect(token).toBeTruthy();
	const headers = { authorization: `Bearer ${token}` };
	const control = await fetch(`${server.origin}/compass/api/folders/placeholder`, { headers });
	expect(control.status).toBe(403);
	const git = await fetch(
		`${server.origin}/stemma/git/ri.stemma.main.repository.demo-transforms.git/info/refs?service=git-receive-pack`,
		{ headers },
	);
	expect(git.status).toBe(403);
	const mcp = await fetch(`${server.origin}/mcp/api/mcp`, {
		method: "POST",
		headers: { ...headers, "content-type": "application/json" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
	});
	expect(mcp.status).toBe(403);
});

import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { createClient } from "@osdk/client";
import { capabilityServer } from "./capability-server";
import { login } from "./auth-server";

const verifier = "osdk-external-app-verifier-0123456789-abcdefghijklmnopqrstuvwxyz";

test("external app exchanges a pkce code and lists flights with the osdk client", async () => {
	const server = await capabilityServer();
	try {
		const { cookie } = await login(server.origin, "admin", "password123");
		const redirectUri = "http://localhost:8080/callback";
		const application = `ri.third-party-applications.main.application.${crypto.randomUUID()}`;
		const registered = await fetch(`${server.origin}/third-party-application-service/api/applications/${application}/clients`, {
			method: "POST",
			headers: { "content-type": "application/json", cookie },
			body: JSON.stringify({ name: "External flight app", redirectUris: [redirectUri], grantTypes: ["AUTHORIZATION_CODE"] }),
		});
		expect(registered.status).toBe(200);
		const { clientId } = (await registered.json()) as { clientId: string };
		const query = new URLSearchParams({ client_id: clientId, response_type: "code", redirect_uri: redirectUri, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "external-app-state", scope: "api:use-ontologies-read" });
		const consent = await fetch(`${server.origin}/multipass/api/oauth2/authorize?${query}`, { headers: { cookie }, redirect: "manual" });
		expect(consent.status).toBe(200);
		expect(await consent.text()).toContain("External flight app");
		const allowed = await fetch(`${server.origin}/multipass/api/oauth2/authorize`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...Object.fromEntries(query), decision: "allow" }), redirect: "manual" });
		expect(allowed.status).toBe(302);
		const callback = new URL(allowed.headers.get("location") ?? "");
		expect(callback.origin + callback.pathname).toBe(redirectUri);
		expect(callback.searchParams.get("state")).toBe("external-app-state");
		const tokenResponse = await fetch(`${server.origin}/multipass/api/oauth2/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code: callback.searchParams.get("code") ?? "", code_verifier: verifier, redirect_uri: redirectUri }) });
		expect(tokenResponse.status).toBe(200);
		const { access_token } = (await tokenResponse.json()) as { access_token: string };
		const client = createClient(server.origin, "ri.ontology.main.ontology.fossantir", async () => access_token);
		const flights = { type: "object", apiName: "flights" } as never;
		const page = await client(flights).fetchPage({ $pageSize: 5 });
		expect(page.data.length).toBeGreaterThan(0);
		expect(page.data[0].origin).toBeTruthy();
		const directory = await mkdtemp(join(process.cwd(), ".local/osdk-pkce-"));
		try {
			const generator = Bun.spawn(["bun", "node_modules/.bin/foundry-sdk-generator", "generatePackage", "--authToken", access_token, "--foundryHostname", server.origin, "--packageName", "flight-pkce-sdk", "--packageVersion", "1.0.0", "--outputDir", directory, "--ontology", "ri.ontology.main.ontology.fossantir", "--objectTypes", "flights"], { stdout: "pipe", stderr: "pipe" });
			const [code, output] = await Promise.all([generator.exited, new Response(generator.stderr).text()]);
			if (code !== 0) throw new Error(output);
			expect(code).toBe(0);
			const generated = await readdir(join(directory, "flight-pkce-sdk"));
			expect(generated).toContain("package.json");
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
		const denied = await fetch(`${server.origin}/api/v2/datasets/ri.foundry.main.dataset.flights`, { headers: { authorization: `Bearer ${access_token}` } });
		expect(denied.status).toBe(403);
	} finally {
		await server.stop();
	}
}, 360_000);

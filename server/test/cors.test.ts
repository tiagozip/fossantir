import { afterEach, expect, test } from "bun:test";
import { corsOrigin, corsPreflight, withCors } from "../lib/cors";

const request = (origin?: string) =>
	new Request("http://localhost/api/v2/ontologies", {
		headers: origin ? { origin } : {},
	});

afterEach(() => {
	delete process.env.FOSSANTIR_CORS_ORIGINS;
});

test("no origin is allowed until FOSSANTIR_CORS_ORIGINS lists it", () => {
	expect(corsOrigin(request("http://localhost:8080"), "/api/v2/ontologies")).toBeUndefined();
	process.env.FOSSANTIR_CORS_ORIGINS = "http://localhost:8080/, https://app.example.com";
	expect(corsOrigin(request("http://localhost:8080"), "/api/v2/ontologies")).toBe(
		"http://localhost:8080",
	);
	expect(corsOrigin(request("https://evil.example.com"), "/api/v2/ontologies")).toBeUndefined();
	expect(corsOrigin(request(), "/api/v2/ontologies")).toBeUndefined();
});

test("only the public api paths get cors headers", () => {
	process.env.FOSSANTIR_CORS_ORIGINS = "http://localhost:8080";
	const req = request("http://localhost:8080");
	expect(corsOrigin(req, "/api/v2/ontologies/fossantir/objects/flights")).toBeDefined();
	expect(corsOrigin(req, "/multipass/api/tokens")).toBeUndefined();
	expect(corsOrigin(req, "/workspace/compass")).toBeUndefined();
});

test("preflight and responses carry the allowed origin without credentials", async () => {
	const preflight = corsPreflight("http://localhost:8080");
	expect(preflight.status).toBe(204);
	expect(preflight.headers.get("access-control-allow-headers")).toContain("authorization");
	expect(preflight.headers.get("access-control-allow-credentials")).toBeNull();
	const response = withCors(Response.json({ ok: true }), "http://localhost:8080");
	expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:8080");
	expect(await response.json()).toEqual({ ok: true });
});

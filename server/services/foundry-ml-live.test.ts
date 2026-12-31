import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { login, startServer } from "../test/auth-server";

describe("foundry-ml-live", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let cookie: string;
	let jwt: string;

	beforeAll(async () => {
		server = await startServer("fossantir_test_ml_live", {
			FOSSANTIR_ADMIN_USERNAME: "admin",
			FOSSANTIR_ADMIN_PASSWORD: "password123",
		});
		const auth = await login(server.origin, "admin", "password123");
		cookie = auth.cookie;
		jwt = auth.jwt;
	});

	afterAll(async () => {
		if (server) await server.stop();
	});

	const headers = () => ({
		cookie: `${cookie}; PALANTIR_TOKEN=${jwt}`,
		authorization: `Bearer ${jwt}`,
	});

	test("GET /foundry-ml-live/api returns empty list", async () => {
		const res = await fetch(`${server.origin}/foundry-ml-live/api`, {
			headers: headers(),
		});
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ values: [], nextPageToken: null });
	});

	test("GET /foundry-ml-live/api/ returns empty list", async () => {
		const res = await fetch(`${server.origin}/foundry-ml-live/api/`, {
			headers: headers(),
		});
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ values: [], nextPageToken: null });
	});

	test("GET /foundry-ml-live/api/unknown returns EndpointNotFound", async () => {
		const res = await fetch(`${server.origin}/foundry-ml-live/api/unknown`, {
			headers: headers(),
		});
		expect(res.status).toBe(404);
		expect(await res.json()).toMatchObject({
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			parameters: { service: "FoundryMlLive" },
		});
	});

	test("GET /foundry-ml-live/api/ri.foundry.main.dataset.123 returns ResourceNotFound", async () => {
		const res = await fetch(
			`${server.origin}/foundry-ml-live/api/ri.foundry.main.dataset.123`,
			{ headers: headers() },
		);
		expect(res.status).toBe(404);
		expect(await res.json()).toMatchObject({
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
		});
	});
});

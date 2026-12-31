import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_tscapp", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

test("the home screen object type count query resolves by name", async () => {
	const response = await fetch(`${server.origin}/graphql-gateway/api/bulk`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie },
		body: JSON.stringify({
			operations: {},
			requests: [
				{
					hash: "66c29469bfcaacb1e72b8fac2cd6e52fb3c25daecbd7fb6c177cf22158ffab77",
					name: "TimeSeriesObjectTypeCount",
					variables: {},
				},
			],
		}),
	});
	const [result] = (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
	expect(result.errors).toBeUndefined();
	expect(typeof result.data.objectTypesV2.totalNumberOfResults).toBe("number");
});

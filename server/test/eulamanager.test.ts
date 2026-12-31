import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let session = { cookie: "", jwt: "" };

beforeAll(async () => {
	server = await startServer("fossantir_test_eulamanager", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "eula test password",
	});
	origin = server.origin;
	session = await login(origin, "admin", "eula test password");
}, 180_000);

afterAll(async () => {
	await server.stop();
});

const getAgreements = () =>
	fetch(`${origin}/multipass-eula-user-manager/api/auth`, {
		headers: { cookie: session.cookie },
	}).then(async (response) => ({ response, body: await response.json() }));

test("list eula agreements and record acceptance", async () => {
	const before = await getAgreements();
	expect(before.response.status).toBe(200);
	expect(before.body.nextPageToken).toBeNull();
	expect(before.body.values).toHaveLength(1);
	expect(before.body.values[0].accepted).toBe(false);

	const accept = await fetch(
		`${origin}/multipass-eula-user-manager/api/auth/agreements/${before.body.values[0].id}/accept`,
		{
			method: "POST",
			headers: { "content-type": "application/json", cookie: session.cookie, origin },
			body: JSON.stringify({}),
		},
	);
	expect(accept.status).toBe(200);
	const accepted = await accept.json();
	expect(accepted.agreementId).toBe(before.body.values[0].id);
	expect(accepted.acceptedAt).toBeString();

	const after = await getAgreements();
	expect(after.body.values[0].accepted).toBe(true);
	expect(after.body.values[0].acceptedAt).toBeString();
});

test("unknown eula paths return a service 404", async () => {
	const response = await fetch(`${origin}/multipass-eula-user-manager/api/auth/missing`, {
		headers: { cookie: session.cookie },
	});
	expect(response.status).toBe(404);
	expect(await response.json()).toEqual({
		errorCode: "NOT_FOUND",
		errorName: "EulaManagerService:ResourceNotFound",
		errorInstanceId: expect.any(String),
		parameters: {},
	});
});

import { afterEach, beforeAll, expect, test } from "bun:test";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { applications, clients } from "../services/third-party-applications";

beforeAll(loadServices);

afterEach(() => {
	applications.clear();
	clients.clear();
});

const prefix = "/third-party-application-service/api";

const user = (name: string, isAdmin = false): CurrentUser => ({
	id: crypto.randomUUID(),
	username: name,
	displayName: name,
	email: "",
	isAdmin,
});

const call = (as: CurrentUser, method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const req = new Request(url, {
		method,
		headers: input === undefined ? {} : { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	return userContext.run(as, async () => {
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});
};

test("other users cannot read, rotate, edit or delete someone's oauth clients", async () => {
	const alice = user("tpa-alice");
	const mallory = user("tpa-mallory");
	const app = await (await call(alice, "POST", "/applications", { name: "alice app" })).json();
	const client = await (await call(alice, "POST", `/applications/${app.rid}/clients`, { name: "alice client" })).json();
	expect(client.clientSecret).toBeString();

	const listed = await (await call(mallory, "GET", "/clients")).json();
	expect(listed.values.some((c: { rid: string }) => c.rid === client.rid)).toBe(false);
	expect(JSON.stringify(listed)).not.toContain(client.clientSecret);
	const apps = await (await call(mallory, "GET", "/applications")).json();
	expect(apps.values.some((a: { rid: string }) => a.rid === app.rid)).toBe(false);
	const scoped = await (await call(mallory, "GET", `/applications/${app.rid}/clients`)).json();
	expect(JSON.stringify(scoped)).not.toContain(client.clientSecret);

	expect((await call(mallory, "GET", `/clients/${client.rid}`)).status).toBe(404);
	expect((await call(mallory, "POST", `/clients/${client.rid}/rotate-secret`)).status).toBe(404);
	expect((await call(mallory, "PUT", `/clients/${client.rid}`, { redirectUris: ["https://evil.example/cb"] })).status).toBe(404);
	expect((await call(mallory, "DELETE", `/clients/${client.rid}`)).status).toBe(404);
	expect((await call(mallory, "DELETE", `/applications/${app.rid}`)).status).toBe(404);

	const own = await (await call(alice, "GET", `/clients/${client.rid}`)).json();
	expect(own.clientSecret).toBe(client.clientSecret);
	expect(own.redirectUris).toEqual([]);
	expect((await call(alice, "GET", `/applications/${app.rid}`)).status).toBe(200);
});

test("owners cannot overwrite the generated client id, secret or owner", async () => {
	const alice = user("tpa-owner");
	const client = await (await call(alice, "POST", "/clients", { name: "c", clientId: "x", ownerId: "y" })).json();
	expect(client.ownerId).toBe(alice.id);
	expect(client.clientId).not.toBe("x");
	const victim = user("tpa-victim");
	const theirs = await (await call(victim, "POST", "/clients", { name: "v" })).json();
	const updated = await (
		await call(alice, "PUT", `/clients/${client.rid}`, { clientId: theirs.clientId, clientSecret: "chosen", ownerId: victim.id })
	).json();
	expect(updated.clientId).toBe(client.clientId);
	expect(updated.clientSecret).toBe(client.clientSecret);
	expect(updated.ownerId).toBe(alice.id);
});

test("admins still see every client", async () => {
	const alice = user("tpa-admin-owner");
	const admin = user("tpa-admin", true);
	const client = await (await call(alice, "POST", "/clients", { name: "admin visible" })).json();
	expect((await call(admin, "GET", `/clients/${client.rid}`)).status).toBe(200);
	const listed = await (await call(admin, "GET", "/clients")).json();
	expect(listed.values.some((c: { rid: string }) => c.rid === client.rid)).toBe(true);
});

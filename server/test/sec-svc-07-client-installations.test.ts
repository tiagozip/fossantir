import { beforeAll, expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method = "GET", input?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: input === undefined ? undefined : JSON.stringify(input),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const member = { ...fallbackUser, id: `installation-member-${crypto.randomUUID()}`, isAdmin: false, roles: [] };
const builder = { ...member, id: `installation-builder-${crypto.randomUUID()}`, roles: ["organization-application-builder"] };

test("only admins and application builders install or remove oauth clients", async () => {
	const client = await (await call("/third-party-application-service/api/clients", "POST", { name: "installed-client" })).json();
	const org = `ri.multipass..organization.${crypto.randomUUID()}`;
	const path = `/multipass/api/client-installations/${client.clientId}?organizationRid=${org}`;
	expect((await call(path, "PUT", { operations: ["read"] })).status).toBe(200);
	await userContext.run(member, async () => {
		expect((await call(path, "PUT", { operations: ["admin"], resources: ["everything"] })).status).toBe(403);
		expect((await call(path, "DELETE")).status).toBe(403);
	});
	const stored = await (await call(path)).json();
	expect(stored.installation.operations).toEqual(["read"]);
	await userContext.run(builder, async () => {
		expect((await call(path, "PUT", { operations: ["write"] })).status).toBe(200);
	});
	expect((await (await call(path)).json()).installation.operations).toEqual(["write"]);
	expect((await call(path, "DELETE")).status).toBe(200);
});

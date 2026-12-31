import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices, type Service } from "../router";
import service from "../services/client-installations";
import thirdParty, { clients, saveClients } from "../services/third-party-applications";

beforeAll(loadServices);

const call = async (target: Service, path: string, method = "GET", input: unknown = {}) => {
	const url = target === service
		? new URL(`http://localhost/multipass/api/client-installations${path.slice("/client-installations".length)}`)
		: new URL(`http://localhost${target.prefix}${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(input),
	}), url, url.pathname);
	expect(response).toBeDefined();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: await response.json() };
};

test("client installation CRUD persists permissions and isolates organizations", async () => {
	const client = (await call(thirdParty, "/clients", "POST", { name: "installation-test" })).body;
	const path = `/client-installations/${client.clientId}`;
	const org = `test-${crypto.randomUUID()}`;
	const scoped = `${path}?organizationRid=${org}`;
	const input = { operations: ["read"], resources: ["resource-one"], markingIds: ["marking-one"], requireConsent: true };
	const saved = await call(service, scoped, "PUT", input);
	expect(saved.status).toBe(200);
	expect(saved.body.installation).toMatchObject(input);
	expect(saved.body.client.clientSecret).toBeUndefined();
	expect((await call(service, scoped)).body).toEqual(saved.body);
	const metadata = clients.get(client.rid);
	if (!metadata) throw new Error("missing persisted client");
	metadata.name = "renamed installation client";
	await saveClients();
	expect((await call(service, scoped)).body.client.name).toBe("renamed installation client");
	metadata.name = client.name;
	await saveClients();
	expect((await call(service, `/client-installations?organizationRid=${org}`)).body).toEqual([saved.body]);
	expect((await call(service, `${path}?organizationRid=other`)).status).toBe(404);
	expect((await call(service, "/client-installations?organizationRid=other")).body).toEqual([]);
	await call(service, scoped, "PUT", { ...input, resources: ["resource-two"] });
	expect((await call(service, scoped)).body.installation.resources).toEqual(["resource-two"]);
	const persisted = await kvGet<Record<string, { installation: { resources: string[] } }>>("multipass-client-installations", "installations");
	expect(persisted?.[`${org}:${client.clientId}`].installation.resources).toEqual(["resource-two"]);
	expect((await call(service, scoped, "DELETE")).status).toBe(200);
	expect((await call(service, scoped)).status).toBe(404);
	expect((await call(service, `/client-installations?organizationRid=${org}`)).body).toEqual([]);
});

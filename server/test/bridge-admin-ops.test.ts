import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const namespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
const other = `ri.compass.main.folder.${crypto.randomUUID()}`;
const send = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: payload === undefined ? undefined : JSON.stringify(payload),
		}),
		url,
		url.pathname,
	);
	expect(response).toBeDefined();
	return response as Response;
};
const call = async (method: string, path: string, payload?: unknown) => {
	const response = await send(method, path, payload);
	expect(response.status).toBe(200);
	return response.json();
};
const ids = (items: { id: string }[]) => items.map((item) => item.id);
const query = (name: string, value: string) => `?${name}=${encodeURIComponent(value)}`;

test("bridge accounts: create or update, list, page, filter, delete and isolate namespaces", async () => {
	const created = await call("PUT", "/admin/create-or-update-bridge-accounts", {
		namespace,
		bridgeAccounts: [
			{ id: "one", displayName: "First" },
			{ id: "two", displayName: "Second" },
		],
	});
	expect(ids(created.bridgeAccounts)).toEqual(["one", "two"]);
	const legacy = await call("GET", `/admin/bridge-accounts${query("namespace", namespace)}`);
	expect(legacy.accounts.map((a: { displayName: string }) => a.displayName)).toEqual(["First", "Second"]);
	const pageOne = await call("PUT", "/admin/bridge-accounts-v2", { namespace, pageSize: 1 });
	expect(ids(pageOne.values)).toEqual(["one"]);
	expect(pageOne.nextPageToken).toBe("1");
	const pageTwo = await call("PUT", "/admin/bridge-accounts-v2", { namespace, pageSize: 1, pageToken: pageOne.nextPageToken });
	expect(ids(pageTwo.values)).toEqual(["two"]);
	expect(pageTwo.nextPageToken).toBeNull();
	expect(ids((await call("PUT", "/admin/bridge-accounts-v2", { namespace, ids: ["two"] })).values)).toEqual(["two"]);
	await call("PUT", "/admin/create-or-update-bridge-accounts", {
		namespace,
		bridgeAccounts: [{ id: "one", displayName: "Updated", region: "eu" }, { id: "three", displayName: "Third" }],
	});
	const updated = (await call("PUT", "/admin/bridge-accounts-v2", { namespace })).values;
	expect(ids(updated)).toEqual(["one", "two", "three"]);
	expect(updated[0]).toMatchObject({ displayName: "Updated", region: "eu" });
	expect((await call("PUT", "/admin/bridge-accounts-v2", { namespace: other })).values).toEqual([]);
	await call("DELETE", "/admin/bridge-accounts", { namespace, ids: ["one", "three"] });
	expect(ids((await call("PUT", "/admin/bridge-accounts-v2", { namespace })).values)).toEqual(["two"]);
	const stored = await kvGet<{ id: string }[]>("chat-bridge", `${namespace}:bridgeAccounts`);
	expect(ids(stored ?? [])).toEqual(["two"]);
});

test("bridge accounts reject malformed writes and deletes", async () => {
	const bad = await send("PUT", "/admin/create-or-update-bridge-accounts", { namespace, bridgeAccounts: [{ displayName: "No id" }] });
	expect(bad.status).toBe(400);
	expect((await bad.json()).errorName).toBe("Default:InvalidArgument");
	const empty = await send("DELETE", "/admin/bridge-accounts", { namespace, ids: [] });
	expect(empty.status).toBe(400);
});

test("gateways: create, legacy create, list, page, update, delete", async () => {
	const gatewayNamespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const first = await call("PUT", "/admin/create-gateways", { namespace: gatewayNamespace, gateways: [{ id: "a", name: "Alpha" }] });
	expect(ids(first.gateways)).toEqual(["a"]);
	const second = await call("PUT", "/admin/gateways", { namespace: gatewayNamespace, gateways: [{ id: "b", name: "Beta" }, { id: "c", name: "Gamma" }] });
	expect(ids(second.gateways)).toEqual(["a", "b", "c"]);
	const legacy = await call("GET", `/admin/gateways${query("namespace", gatewayNamespace)}`);
	expect(legacy.gateways[0].name).toBe("Alpha");
	expect(ids((await call("PUT", "/admin/gateways-v2", { namespace: gatewayNamespace })).values)).toEqual(["a", "b", "c"]);
	const listed = await call("PUT", "/admin/list-gateways", { namespace: gatewayNamespace, pageSize: 2 });
	expect(ids(listed.values)).toEqual(["a", "b"]);
	expect(ids((await call("PUT", "/admin/list-gateways", { namespace: gatewayNamespace, pageSize: 2, pageToken: listed.nextPageToken })).values)).toEqual(["c"]);
	await call("PUT", "/admin/create-gateways", { namespace: gatewayNamespace, gateways: [{ id: "b", name: "Beta2" }] });
	expect((await call("PUT", "/admin/gateways-v2", { namespace: gatewayNamespace, ids: ["b"] })).values[0].name).toBe("Beta2");
	await call("DELETE", "/admin/gateways", { namespace: gatewayNamespace, gatewayIds: ["a", "c"] });
	expect(ids((await call("PUT", "/admin/list-gateways", { namespace: gatewayNamespace })).values)).toEqual(["b"]);
	expect((await call("GET", `/admin/gateways${query("namespace", other)}`)).gateways).toEqual([]);
});

test("bridge admin operations require an admin", async () => {
	await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
		const denied = await send("PUT", "/admin/bridge-accounts-v2", { namespace });
		expect(denied.status).toBe(403);
		const write = await send("PUT", "/admin/create-gateways", { namespace, gateways: [{ id: "x" }] });
		expect(write.status).toBe(403);
	});
	expect(ids((await call("PUT", "/admin/gateways-v2", { namespace })).values)).not.toContain("x");
});

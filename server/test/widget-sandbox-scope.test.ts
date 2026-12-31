import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { authenticate } from "../lib/auth";
import { createUser, asCurrent } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import objectSets from "../services/object-set-service";
import registry from "../services/widget-registry";
import sets from "../services/widget-registry-sets";

const base = "/widget-registry/api";
const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const ctx = { method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input };
	const response = await (path.startsWith("/widget-sets") ? sets : registry).handle(ctx);
	if (!response) throw new Error(`${method} ${path} unhandled`);
	return response;
};
const read = async (method: string, path: string, input?: unknown) => (await call(method, path, input)).json();

test("sandboxes and saved widget release scopes persist and resolve", async () => {
	const user = await createUser({ username: `widget-scope-${crypto.randomUUID()}` });
	await userContext.run(asCurrent(user), async () => {
	const sandbox = await read("POST", "/sandboxes/v4", { widgetSetRid: "set-a" });
	expect((await read("GET", `/sandboxes/v4/${sandbox.sandboxRid}`)).id).toBe(sandbox.id);
	const objectSetUrl = new URL("http://localhost/object-set-service/api/objectSets/temporary");
	const objectSetResponse = await objectSets.handle({ req: new Request(objectSetUrl, { method: "POST" }), url: objectSetUrl, path: objectSetUrl.pathname, method: "POST", body: async () => ({ objectSet: { type: "static", static: { objectRids: [] } } }) });
	if (!objectSetResponse) throw new Error("Object set creation unhandled");
	const { objectSetRid } = await objectSetResponse.json();
	const scoped = await read("POST", `/scope/${sandbox.sandboxRid}/token`, { branchRid: "branch-a", additionalResources: [{ type: "temporaryObjectSet", temporaryObjectSet: objectSetRid }] });
	expect(scoped.type).toBe("success");
	await userContext.run({ ...asCurrent(user), id: "other", isAdmin: false }, async () => {
		expect((await call("POST", `/scope/${sandbox.sandboxRid}/token`, {})).status).toBe(403);
	});
	const token = scoped.success.scopedToken;
	const headers = { authorization: `Bearer ${token}`, "sandbox-rid": sandbox.sandboxRid };
	const path = `http://localhost/object-set-service/api/objectSets/${objectSetRid}`;
	const authenticated = await authenticate(new Request(path, { headers }));
	expect(authenticated.kind).toBe("token");
	if (authenticated.kind !== "token") throw new Error("Scoped token rejected");
	expect((await kvGet<{ branchRid: string; resourceRids: string[] }>("widget-token-scopes", authenticated.tokenId))).toMatchObject({ branchRid: "branch-a", resourceRids: [objectSetRid] });
	expect((await authenticate(new Request("http://localhost/multipass/api/whoami", { headers }))).kind).toBe("invalid");
	expect((await authenticate(new Request(path, { method: "DELETE", headers }))).kind).toBe("invalid");
	expect((await authenticate(new Request(`${path}?extra=true`, { headers }))).kind).toBe("invalid");
	expect((await authenticate(new Request(`http://localhost/object-set-service/api/objectSets/ri.object-set.main.temporary-object-set.${crypto.randomUUID()}`, { headers }))).kind).toBe("invalid");
	const allowedResponse = await objectSets.handle({ req: new Request(path, { headers }), url: new URL(path), path: new URL(path).pathname, method: "GET", body: async () => ({}) });
	if (!allowedResponse) throw new Error("Object set read unhandled");
	expect((await allowedResponse.json()).objectSet.objectSet).toEqual({ type: "static", static: { objectRids: [] } });
	expect((await authenticate(new Request(path, { headers: { ...headers, "sandbox-rid": "wrong" } }))).kind).toBe("invalid");
	expect((await call("POST", `/scope/${sandbox.sandboxRid}/token`, { additionalResources: [{ type: "unknown" }] })).status).toBe(400);
	expect((await call("POST", "/scope/ri.widget-registry.main.sandbox.absent/token", {})).status).toBe(404);
	expect((await call("DELETE", `/sandboxes/v4/${sandbox.sandboxRid}`)).status).toBe(204);
	expect((await call("GET", `/sandboxes/v4/${sandbox.sandboxRid}`)).status).toBe(404);
	expect((await authenticate(new Request(path, { headers }))).kind).toBe("invalid");
	const set = await read("POST", "/widget-sets", { name: "scoped" });
	await read("POST", `/widget-sets/${set.rid}/releases`, { version: "1.0.0" });
	expect((await call("PUT", `/scope/${set.rid}/release/2.0.0/save`, { inputA: "x" })).status).toBe(404);
	expect((await call("PUT", `/scope/${set.rid}/release/1.0.0/save`, { inputA: "x" })).status).toBe(200);
	expect((await read("GET", `/scope/${set.rid}/release/1.0.0/saved`)).metadata).toEqual({ inputA: "x" });
	expect((await read("PUT", "/scope/saved/bulk", { releases: [{ widgetSetRid: set.rid, widgetSetVersion: "1.0.0" }] })).metadata[`${set.rid}@1.0.0`]).toEqual({ inputA: "x" });
	expect((await read("PUT", "/scope/saved/bulk", { releases: [{ widgetSetRid: set.rid, widgetSetVersion: "absent" }] })).metadata).toEqual({});
	});
});

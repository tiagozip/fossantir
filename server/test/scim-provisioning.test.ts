import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { migrate } from "../db";
import { createAdministrativeProvider, createSession, deleteProvider, getUser, listGroups, lookupSession } from "../lib/accounts";
import { administration, saveAdministration } from "../lib/authentication-providers";
import { dispatch, loadServices } from "../router";

let provider: Awaited<ReturnType<typeof createAdministrativeProvider>>;
const token = randomBytes(24).toString("base64url");
const external = crypto.randomUUID();
const created: string[] = [];

beforeAll(async () => {
	await migrate();
	await loadServices();
	provider = await createAdministrativeProvider("userDirectoryV2", `SCIM ${external}`);
	const data = await administration(provider);
	data.settings.scimEnabled = true;
	data.settings.scimTokenHash = createHash("sha256").update(token).digest("hex");
	await saveAdministration(provider.id, data);
});
afterAll(async () => {
	if (provider) await deleteProvider(provider.id);
});
const call = async (method: string, path: string, value?: unknown, bearer = token) => {
	const url = new URL(`http://localhost/scim/v2/${provider.id}${path}`);
	const response = await dispatch(new Request(url, { method, headers: { authorization: `Bearer ${bearer}`, "content-type": "application/scim+json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("SCIM provisions, updates and deprovisions users and groups", async () => {
	expect((await call("GET", "/Users", undefined, "wrong")).status).toBe(401);
	const userResponse = await call("POST", "/Users", { schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], externalId: `user-${external}`, userName: `scim-${external}`, displayName: "Provisioned user", emails: [{ value: `${external}@example.test` }], active: true });
	expect(userResponse.status).toBe(201);
	const user = await userResponse.json();
	created.push(user.id);
	expect(await getUser(user.id)).toMatchObject({ displayName: "Provisioned user", status: "active" });
	const groupResponse = await call("POST", "/Groups", { externalId: `group-${external}`, displayName: `SCIM team ${external}`, members: [{ value: user.id }] });
	expect(groupResponse.status).toBe(201);
	const group = await groupResponse.json();
	created.push(group.id);
	expect((await listGroups()).find((value) => value.id === group.id)?.members).toEqual([user.id]);
	const session = await createSession(user.id, "127.0.0.1", "scim-test");
	expect((await lookupSession(session.id))?.id).toBe(user.id);
	expect((await call("GET", `/Users/${user.id}`)).status).toBe(200);
	expect((await call("PATCH", `/Groups/${group.id}`, { Operations: [{ op: "remove", path: "members", value: [{ value: user.id }] }] })).status).toBe(200);
	expect((await listGroups()).find((value) => value.id === group.id)?.members).toEqual([]);
	expect((await call("PATCH", `/Groups/${group.id}`, { Operations: [{ op: "add", path: "members", value: [{ value: user.id }] }] })).status).toBe(200);
	expect((await listGroups()).find((value) => value.id === group.id)?.members).toEqual([user.id]);
	const list = await (await call("GET", `/Users?filter=userName%20eq%20%22scim-${external}%22`)).json();
	expect(list).toMatchObject({ totalResults: 1, Resources: [{ id: user.id }] });
	expect((await call("PATCH", `/Users/${user.id}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations: [{ op: "replace", path: "active", value: false }] })).status).toBe(200);
	expect((await getUser(user.id))?.status).toBe("disabled");
	expect(await lookupSession(session.id)).toBeUndefined();
	const data = await administration(provider);
	data.settings.scimTokenHash = createHash("sha256").update("rotated-token").digest("hex");
	await saveAdministration(provider.id, data);
	expect((await call("GET", "/Users")).status).toBe(401);
	expect((await call("GET", "/Users", undefined, "rotated-token")).status).toBe(200);
	data.settings.scimTokenHash = createHash("sha256").update(token).digest("hex");
	await saveAdministration(provider.id, data);
	expect((await call("DELETE", `/Groups/${group.id}`)).status).toBe(204);
	expect((await listGroups()).some((value) => value.id === group.id)).toBe(false);
	expect((await call("DELETE", `/Users/${user.id}`)).status).toBe(204);
	expect((await getUser(user.id))?.status).toBe("disabled");
});

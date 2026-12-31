import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const hostPath = (enrollmentRid: string, host: string) => `/control-panel/api/host-settings/enrollments/${enrollmentRid}/hosts/${host}`;
const call = async (method: string, path: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeDefined();
	return response as Response;
};

test("enrollment host settings round trip, isolate and delete", async () => {
	const rid = `enrollment-${crypto.randomUUID()}`;
	const path = hostPath(rid, "login.example.com");
	const other = hostPath(rid, "other.example.com");
	const settings = { defaultRealm: "internal", loginInstructions: "Welcome" };
	expect(await (await call("GET", path)).json()).toBeNull();
	expect((await call("PUT", path, settings)).status).toBe(204);
	await call("PUT", other, { loginInstructions: "Other" });
	expect(await (await call("GET", hostPath(rid, "LOGIN.EXAMPLE.COM"))).json()).toEqual(settings);
	const replacement = { loginTabTitle: "Sign in" };
	expect((await call("PUT", path, replacement)).status).toBe(204);
	expect(await (await call("GET", path)).json()).toEqual(replacement);
	expect(await (await call("GET", hostPath(`${rid}-other`, "login.example.com"))).json()).toBeNull();
	expect((await call("DELETE", path)).status).toBe(204);
	expect(await (await call("GET", path)).json()).toBeNull();
	expect((await (await call("GET", other)).json()).loginInstructions).toBe("Other");
	await call("DELETE", other);
});

test("encoded host settings keys remain distinct and delete persisted state", async () => {
	const enrollment = `encoded:${crypto.randomUUID()}`;
	const host = "login:8443.example.test";
	const path = hostPath(encodeURIComponent(enrollment), encodeURIComponent(host));
	const settings = { loginInstructions: "Encoded host", loginTabTitle: "Local sign in" };
	expect((await call("PUT", path, settings)).status).toBe(204);
	const guest = { ...fallbackUser, isAdmin: false };
	expect((await userContext.run(guest, () => call("PUT", path, { loginInstructions: "Unapproved" }))).status).toBe(403);
	expect((await userContext.run(guest, () => call("DELETE", path))).status).toBe(403);
	const key = `${encodeURIComponent(enrollment)}:${encodeURIComponent(host)}`;
	expect(await kvGet("control-panel:host-settings", key)).toEqual(settings);
	expect(await (await call("GET", path)).json()).toEqual(settings);
	expect((await call("DELETE", path)).status).toBe(204);
	expect(await kvGet("control-panel:host-settings", key)).toBeUndefined();
	expect(await (await call("GET", path)).json()).toBeNull();
});

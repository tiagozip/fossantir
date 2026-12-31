import { beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { org } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const contextPath = `/control-panel/api/enrollment-setup-management/enrollment/${enrollmentRid}/context`;
const deletePath = (id: string) => `/control-panel/api/enrollment-setup-management/enrollment/${enrollmentRid}/context/${id}`;
const linkPath = (id: string) => `/control-panel/api/enrollment-setup-management/enrollment/${enrollmentRid}/context/${id}/setup-link`;
const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(value) });
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};
const data = async (method: string, path: string, value: unknown = {}) => {
	const res = await call(method, path, value);
	expect(res.status).toBe(200);
	return res.json();
};

test("setup contexts and links persist, rotate, revoke and delete", async () => {
	const name = `Setup ${crypto.randomUUID()}`;
	const created = await data("POST", contextPath, { name, administratorGrants: ["ENROLLMENT"] });
	expect(created.contextId).toBeString();
	const id = created.contextId;
	const contexts = await data("GET", contextPath);
	expect(contexts.contexts.find((context: { id: string }) => context.id === id)).toMatchObject({ name, administratorGrants: ["ENROLLMENT"] });
	expect((await call("POST", contextPath, { name: name.toLowerCase(), administratorGrants: ["ENROLLMENT"] })).status).toBe(400);
	expect((await call("POST", contextPath, { name: "Invalid", administratorGrants: ["ORGANIZATION"], organizationRid: "missing" })).status).toBe(400);
	const orgContext = await data("POST", contextPath, { name: `Org ${name}`, administratorGrants: ["ORGANIZATION", "ORGANIZATION"], organizationRid: org.rid });
	expect((await data("GET", contextPath)).contexts.find((context: { id: string }) => context.id === orgContext.contextId)).toMatchObject({ administratorGrants: ["ORGANIZATION"], organizationRid: org.rid });
	expect((await call("DELETE", deletePath(orgContext.contextId))).status).toBe(204);
	expect(await (await call("GET", `/control-panel/api/enrollment-setup-management/enrollment/ri.control-panel.main.enrollment.missing/context`)).json()).toMatchObject({ errorName: "ControlPanel:NotFound" });
	const first = await data("POST", linkPath(id));
	expect(first.link).toContain(id);
	expect(first.password).toBeString();
	expect((await data("GET", contextPath)).contexts.find((context: { id: string }) => context.id === id).linkInfo).toEqual(first.linkInfo);
	const second = await data("POST", linkPath(id));
	expect(second.password).not.toBe(first.password);
	expect((await kvGet<{ secrets: Record<string, string> }>("enrollment-setup-management", enrollmentRid))?.secrets[id]).toBe(createHash("sha256").update(second.password).digest("hex"));
	expect((await call("DELETE", linkPath(id))).status).toBe(204);
	expect((await data("GET", contextPath)).contexts.find((context: { id: string }) => context.id === id).linkInfo).toBeUndefined();
	expect((await kvGet<{ secrets: Record<string, string> }>("enrollment-setup-management", enrollmentRid))?.secrets[id]).toBeUndefined();
	const active = await data("POST", linkPath(id));
	const listed = (await data("GET", contextPath)).contexts.find((context: { id: string }) => context.id === id);
	expect(listed.linkInfo).toEqual(active.linkInfo);
	expect(listed).not.toHaveProperty("password");
	expect((await kvGet<{ secrets: Record<string, string> }>("enrollment-setup-management", enrollmentRid))?.secrets[id]).toBeString();
	expect((await call("DELETE", deletePath(id))).status).toBe(204);
	expect((await kvGet<{ secrets: Record<string, string> }>("enrollment-setup-management", enrollmentRid))?.secrets[id]).toBeUndefined();
	expect((await data("GET", contextPath)).contexts.some((context: { id: string }) => context.id === id)).toBe(false);
	expect((await call("POST", linkPath(id))).status).toBe(404);
	expect((await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("GET", contextPath))).status).toBe(403);
});

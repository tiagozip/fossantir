import { expect, test } from "bun:test";
import svc from "../services/control-panel";

const call = async (path: string, method: string, body?: unknown) => {
	const url = new URL(path, "http://localhost:5321");
	const response = await svc.handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	});
	return response;
};

test("register-for-deletion and unregister-for-deletion are no-ops that return null", async () => {
	const r1 = await call(
		"/control-panel/api/admin/enrollment/test-rid/register-for-deletion",
		"PUT",
	);
	expect(await r1?.json()).toBeNull();
	const r2 = await call(
		"/control-panel/api/admin/enrollment/test-rid/unregister-for-deletion",
		"PUT",
	);
	expect(await r2?.json()).toBeNull();
	const r3 = await call(
		"/control-panel/api/admin/enrollment/test-rid/set-palantir-support-organization",
		"PUT",
	);
	expect(await r3?.json()).toBeNull();
});

test("file system actions other than mark-as-default and mark-as-non-default return null", async () => {
	const r1 = await call(
		"/control-panel/api/filesystems/ri.compass.main.filesystem.fossantir/some-other-action",
		"PUT",
	);
	expect(await r1?.json()).toBeNull();
	const r2 = await call(
		"/control-panel/api/filesystems/ri.compass.main.filesystem.fossantir/mark-as-default",
		"PUT",
	);
	expect(await r2?.json()).toBeNull();
	const r3 = await call(
		"/control-panel/api/filesystems/ri.compass.main.filesystem.fossantir/mark-as-non-default",
		"PUT",
	);
	expect(await r3?.json()).toBeNull();
});

test("admin/enrollment-creation-info reports enableCreation: false", async () => {
	const r = await call(
		"/control-panel/api/admin/enrollment-creation-info",
		"GET",
	);
	const json = await r?.json();
	expect(json?.enableCreation).toBe(false);
});

test("control-panel/edge-settings, read through ummApi, reports edge mode off", async () => {
	const r = await call(
		"/control-panel/api/control-panel/edge-settings",
		"GET",
	);
	expect(r?.status).toBe(200);
	expect(await r?.json()).toEqual({ edgeModeEnabled: false });
});

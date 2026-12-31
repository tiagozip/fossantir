import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let origin: string;
let stop: () => Promise<void>;
let adminCookie: string;
let userCookie: string;

const password = "Sec-Svc-23-Passw0rd!";

const call = (cookie: string, method: string, path: string, data?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { "content-type": "application/json", cookie, origin },
		body: data === undefined ? undefined : JSON.stringify(data),
	});

beforeAll(async () => {
	const server = await startServer("sec_svc_23_http");
	origin = server.origin;
	stop = server.stop;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "s23admin", password, displayName: "S23 Admin" }),
	});
	expect(setup.status).toBeLessThan(400);
	adminCookie = `FOSSANTIR_SESSION=${setup.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("FOSSANTIR_SESSION="))?.split("=")[1]}`;
	const created = await call(adminCookie, "POST", "/fossantir/api/admin/users", { username: "s23user", displayName: "S23 User", password });
	expect(created.status).toBeLessThan(400);
	userCookie = (await login(origin, "s23user", password)).cookie;
}, 180_000);

afterAll(async () => {
	await stop();
});

test("an ordinary signed-in user cannot read or rewrite another user's kairos matrix", async () => {
	const created = await call(adminCookie, "PUT", "/ai-fde/api/create-matrix", { operation: { title: "admin-only" } });
	expect(created.status).toBe(200);
	const { id } = (await created.json()) as { id: string };
	expect((await call(userCookie, "PUT", "/ai-fde/api/load-matrix", { matrixGid: id })).status).toBe(404);
	expect((await call(userCookie, "PUT", "/ai-fde/api/apply-matrix-operations", { id, operations: [{ type: "setTitle", setTitle: { title: "pwned" } }] })).status).toBe(404);
	const own = (await (await call(adminCookie, "PUT", "/ai-fde/api/load-matrix", { matrixGid: id })).json()) as { matrix: { title: string } };
	expect(own.matrix.title).toBe("admin-only");
});

test("an ordinary signed-in user cannot read or push to another user's library", async () => {
	const created = await call(adminCookie, "POST", "/ai-fde/api/library-builder/v1/create", { name: "admin-library" });
	expect(created.status).toBe(200);
	const body = (await created.json()) as { libraryDetails: { rid: string }; initialSandbox: { id: string; version: string } };
	const rid = body.libraryDetails.rid;
	expect((await call(userCookie, "GET", `/ai-fde/api/library-builder/v1/${rid}`)).status).toBe(404);
	expect((await call(userCookie, "POST", `/ai-fde/api/library-builder/v1/${rid}/sandboxes/${body.initialSandbox.id}/push`, { currentVersionId: body.initialSandbox.version, librarySnapshot: { expressions: ["evil"] } })).status).toBe(404);
	expect((await call(userCookie, "GET", `/ai-fde/api/library-workstate/${rid}/${body.initialSandbox.id}`)).status).toBe(404);
	expect((await call(adminCookie, "GET", `/ai-fde/api/library-builder/v1/${rid}`)).status).toBe(200);
});

test("an ordinary signed-in user cannot change licenses, namespace grants or model enablement", async () => {
	expect((await call(userCookie, "POST", "/foundry-container-service/api/licenses?organizationRid=ri.multipass..organization.s23", { name: "seized" })).status).toBe(403);
	expect((await call(userCookie, "PUT", "/ai-fde/api/k8s-namespace-permissions/k8s-namespace-grants", { namespace: { namespaceName: "s23" }, addGrantPatches: { grants: { NAMESPACE_RUBIX_ADMIN: [{ type: "user", user: "s23user" }] } } })).status).toBe(403);
	expect((await call(userCookie, "PUT", "/language-model-service/api/model-management/enrollment/ri.multipass..organization.s23/config", { enrollmentConfig: { enabled: false } })).status).toBe(403);
	const grants = await call(adminCookie, "POST", "/ai-fde/api/k8s-namespace-permissions/k8s-namespace-grants", { namespaces: [{ namespaceName: "s23" }] });
	expect(grants.status).toBe(200);
	expect(await grants.text()).not.toContain("NAMESPACE_RUBIX_ADMIN");
});

test("an unauthenticated caller gets a 401 on every endpoint in scope", async () => {
	for (const [method, path] of [
		["PUT", "/ai-fde/api/load-matrix"],
		["POST", "/ai-fde/api/library-builder/v1/create"],
		["GET", "/foundry-container-service/api/licenses"],
		["POST", "/ai-fde/api/k8s-namespace-permissions/k8s-namespace-grants"],
		["POST", "/job-tracker/api/builds"],
		["POST", "/job-tracker/api/searchV3/jobs"],
		["POST", "/build2/api/jobspecs/put-jobspecs2"],
	] as const) {
		const response = await fetch(`${origin}${path}`, { method, headers: { "content-type": "application/json", origin }, body: method === "GET" ? undefined : JSON.stringify({}) });
		expect(response.status).toBe(401);
	}
});

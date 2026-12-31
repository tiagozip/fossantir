import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_app_index_redirects");
	origin = server.origin;
	await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({
			username: "admin",
			displayName: "Admin",
			password: "admin password 1",
		}),
	});
	cookie = (await login(origin, "admin", "admin password 1")).cookie;
}, 180000);

afterAll(async () => {
	await server.stop();
});

const follow = (path: string) =>
	fetch(`${origin}${path}`, {
		headers: { cookie, accept: "text/html" },
		redirect: "manual",
	});

test("the bare templates route opens the splash view the client router has", async () => {
	for (const path of ["/workspace/templates", "/workspace/templates/"]) {
		const response = await follow(path);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(`${origin}/workspace/templates/splash`);
	}
});

test("the bare cipher route opens the cipher splash page", async () => {
	for (const path of ["/workspace/cipher-app", "/workspace/cipher-app/"]) {
		const response = await follow(path);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(`${origin}/workspace/cipher-app/splash`);
	}
});

test("the bare restricted-view route opens the seeded flights preview", async () => {
	for (const path of ["/workspace/restricted-view", "/workspace/restricted-view/"]) {
		const response = await follow(`${path}?tab=data`);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(
			`${origin}/workspace/restricted-view/preview/ri.gps.main.restricted-view.flights?tab=data`,
		);
	}
	const preview = await follow(
		"/workspace/restricted-view/preview/ri.gps.main.restricted-view.flights",
	);
	expect(preview.status).toBe(200);
	expect(await preview.text()).toContain('<base href="/workspace/restricted-view/">');
});

test("the aip route opens the autopilot app whose router base it shares", async () => {
	const response = await follow("/workspace/aip?x=1");
	expect(response.status).toBe(302);
	expect(response.headers.get("location")).toBe(`${origin}/workspace/aip-autopilot/?x=1`);
});

test("the bare oauth2-clients route keeps the authorization response query on the callback", async () => {
	for (const path of ["/workspace/oauth2-clients", "/workspace/oauth2-clients/"]) {
		const response = await follow(`${path}?code=abc&state=e30%3D`);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(
			`${origin}/workspace/oauth2-clients/callback?code=abc&state=e30%3D`,
		);
	}
	const callback = await follow("/workspace/oauth2-clients/callback?code=abc");
	expect(callback.status).toBe(200);
});

test("the bare ml route opens the model library whose chunks the corpus has", async () => {
	for (const path of ["/workspace/ml", "/workspace/ml/"]) {
		const response = await follow(path);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(`${origin}/workspace/ml/library`);
	}
});

test("the bare model route opens the seeded demo model", async () => {
	const rid = "ri.models.main.model.demo";
	const target = `/workspace/model/info/${rid}`;
	for (const path of ["/workspace/model", "/workspace/model/"]) {
		const response = await follow(`${path}?branch=master`);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(`${origin}${target}?branch=master`);
	}
	const shell = await follow(target);
	expect(shell.status).toBe(200);
	expect(await shell.text()).toContain("/workspace/model/");
	const model = await fetch(`${origin}/models/api/model/${rid}`, { headers: { cookie } });
	expect(model.status).toBe(200);
	expect(await model.json()).toMatchObject({ rid, name: "Demo model", branches: ["master"] });
});

test("the bare splash route opens compass home instead of the client 404", async () => {
	for (const path of ["/workspace/splash", "/workspace/splash/"]) {
		const response = await follow(path);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(`${origin}/workspace/compass/home`);
	}
	const app = await follow("/workspace/splash/vulcan");
	expect(app.status).toBe(200);
});

test("the redirect targets serve a shell", async () => {
	for (const path of ["/workspace/templates/splash", "/workspace/aip-autopilot/", "/workspace/ml/library", "/workspace/cipher-app/splash"]) {
		const response = await follow(path);
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("<base href=");
	}
});

test("the bare object view route opens the seeded customer", async () => {
	for (const path of ["/workspace/object-view", "/workspace/object-view/"]) {
		const response = await follow(path);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(
			`${origin}/workspace/object-view/ri.phonograph2-objects.main.object.customers.1`,
		);
	}
	const object = await follow(
		"/workspace/object-view/ri.phonograph2-objects.main.object.customers.1",
	);
	expect(object.status).toBe(200);
	expect(await object.text()).toContain("<base href=");
});

test("the bare fusion route goes straight to compass", async () => {
	for (const path of ["/workspace/fusion", "/workspace/fusion/"]) {
		const response = await follow(path);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(`${origin}/workspace/compass`);
	}
	const doc = await follow(
		"/workspace/fusion/spreadsheet/ri.fusion.main.document.welcome/spreadsheet/sheet1",
	);
	expect(doc.status).toBe(200);
});

test("bare resource management child paths move under the enrollment rid", async () => {
	const rid = "ri.resource-policy-manager..resource-management-enrollment.fossantir";
	for (const page of ["overview", "analysis?groupBy=project", "reports"]) {
		const response = await follow(`/workspace/resource-management/${page}`);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(`${origin}/workspace/resource-management/${rid}/${page}`);
	}
	const canonical = await follow(`/workspace/resource-management/${rid}/overview`);
	expect(canonical.status).toBe(200);
	expect(await canonical.text()).toContain("<base href=");
});

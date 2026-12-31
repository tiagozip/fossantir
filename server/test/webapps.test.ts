import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_webapps", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

const get = (path: string, headers: Record<string, string> = {}) =>
	fetch(`${server.origin}${path}`, { redirect: "manual", headers });

test("blueprint apps render inside the workspace shell for admins", async () => {
	for (const app of ["connections", "access"]) {
		const direct = await get(`/workspace/fossantir-${app}/`, { cookie });
		expect(direct.status).toBe(302);
		expect(direct.headers.get("location")).toContain(`/workspace/control-panel/enrollment/ri.control-panel.main.enrollment.fossantir/home?fossantir=${app}`);
		const shell = await get(`/workspace/fossantir-${app}/?embedded=1`, { cookie });
		expect(shell.status).toBe(200);
		const html = await shell.text();
		expect(html).toContain(`/fossantir-app/${app}.js`);
		expect(html).toContain("shell-application");
		const script = await get(`/fossantir-app/${app}.js`, { cookie });
		expect(script.status).toBe(200);
		expect(script.headers.get("content-type")).toContain("javascript");
		const source = await script.text();
		expect(source.length).toBeGreaterThan(50_000);
		expect(source).toContain("fossantir-app");
	}
}, 60000);

test("blueprint apps are not served to anonymous visitors or for unknown names", async () => {
	expect((await get("/workspace/fossantir-connections")).status).toBe(302);
	expect((await get("/fossantir-app/connections.js")).status).toBe(401);
	expect((await get("/fossantir-app/nope.js", { cookie })).status).toBe(404);
});

test("the control panel shell loads the fossantir sections patch and the global sidebar does not list the apps", async () => {
	const panel = await (
		await get(
			"/workspace/control-panel/enrollment/ri.control-panel.main.enrollment.fossantir/home",
			{ cookie },
		)
	).text();
	expect(panel).toContain("/patches/control-panel-sections.js");
	const other = await (await get("/workspace/compass", { cookie })).text();
	expect(other).not.toContain("/patches/control-panel-sections.js");
	const sections = await (
		await get("/patches/control-panel-sections.js", { cookie })
	).text();
	expect(sections).toContain("fossantir-connections?embedded=1");
	expect(sections).toContain("fossantir-access?embedded=1");
	const adminLink = await (
		await get("/patches/admin-link.js", { cookie })
	).text();
	expect(adminLink).not.toContain("fossantir-connections");
	expect(adminLink).toContain("/workspace/control-panel/enrollment/");
});

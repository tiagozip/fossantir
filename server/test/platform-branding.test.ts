import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let admin = { cookie: "" };
let member = { cookie: "" };

const orgRid = "ri.multipass..organization.0000";
const png =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#c33"/></svg>`;
const svgUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

beforeAll(async () => {
	server = await startServer("fossantir_test_branding", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
		FOSSANTIR_PRODUCT: "foundry",
	});
	admin = await login(server.origin, "root", "root password 1");
	await fetch(`${server.origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: admin.cookie },
		body: JSON.stringify({ username: "pat", password: "pat password 12" }),
	});
	member = await login(server.origin, "pat", "pat password 12");
}, 180_000);

afterAll(() => server.stop());

const settings = (
	scope: "organizations" | "enrollments",
	rid: string,
	action: string,
	method: string,
	body: unknown,
	cookie = admin.cookie,
) =>
	fetch(`${server.origin}/workspace/api/settings/${scope}/${rid}${action}`, {
		method,
		headers: { "content-type": "application/json", cookie },
		body: JSON.stringify(body),
	});

const orgPut = (setting: unknown, cookie?: string) =>
	settings("organizations", orgRid, "/setting-v2", "PUT", setting, cookie);

const orgRead = async (names: string[]) =>
	(
		await (
			await settings("organizations", orgRid, "/settings-v2", "POST", {
				settingNames: names,
			})
		).json()
	).settings;

const logo = (cookie = "") =>
	fetch(`${server.origin}/login/logo.svg`, { headers: { cookie } });

const shellBranding = async () => {
	const html = await (
		await fetch(`${server.origin}/workspace/compass`, {
			headers: { cookie: admin.cookie },
		})
	).text();
	const meta =
		/name="x-workspace-page-environment-data" content="([^"]+)"/.exec(
			html,
		)?.[1];
	return JSON.parse(
		(meta ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&"),
	).platformBranding;
};

test("the login logo is the default until an admin sets one", async () => {
	const response = await logo();
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toBe("image/svg+xml");
	expect(await response.text()).toContain("<svg");
	expect((await shellBranding()).mediumLogo).toBeNull();
});

test("an admin saves a logo that the settings read returns", async () => {
	const saved = await orgPut({ type: "platformLogo", platformLogo: png });
	expect(saved.status).toBe(200);
	expect(await orgRead(["PLATFORM_LOGO"])).toEqual([
		{ type: "platformLogo", platformLogo: png },
	]);
	expect(await orgRead(["PLATFORM_LOGO_LARGE"])).toEqual([]);
});

test("the login page serves the saved logo with its own content type", async () => {
	const response = await logo();
	expect(response.headers.get("content-type")).toBe("image/png");
	expect(response.headers.get("x-content-type-options")).toBe("nosniff");
	const bytes = Buffer.from(await response.arrayBuffer());
	expect(bytes.equals(Buffer.from(png.split(",")[1], "base64"))).toBe(true);
	const alias = await fetch(`${server.origin}/login/logo`);
	expect(alias.headers.get("content-type")).toBe("image/png");
});

test("the workspace shell carries the branding for the client", async () => {
	expect(await shellBranding()).toEqual({
		favicon: null,
		largeLogo: null,
		mediumLogo: png,
		smallLogo: null,
		platformTitle: "Foundry",
	});
});

test("a configured title takes precedence over the product title", async () => {
	const response = await orgPut({
		type: "platformTitle",
		platformTitle: "Local workspace",
	});
	expect(response.status).toBe(200);
	expect((await shellBranding()).platformTitle).toBe("Local workspace");
});

test("an svg logo is served sandboxed", async () => {
	await orgPut({ type: "platformLogo", platformLogo: svgUrl });
	const response = await logo();
	expect(response.headers.get("content-type")).toBe("image/svg+xml");
	expect(response.headers.get("content-security-policy")).toContain("sandbox");
	expect(await response.text()).toBe(svg);
});

test("an organization logo wins over the enrollment one", async () => {
	const enrollment = "ri.control-panel.main.enrollment.fossantir";
	await settings("enrollments", enrollment, "/setting", "PUT", {
		setting: { type: "platformLogoSmall", platformLogoSmall: png },
	});
	expect((await shellBranding()).smallLogo).toBe(png);
	expect((await shellBranding()).mediumLogo).toBe(svgUrl);
	await settings("organizations", orgRid, "", "DELETE", {
		settingNames: ["PLATFORM_LOGO"],
	});
	expect((await logo()).headers.get("content-type")).toBe("image/png");
	await settings("enrollments", enrollment, "", "DELETE", {
		settingNames: ["PLATFORM_LOGO_SMALL"],
	});
});

test("removing the logo restores the default", async () => {
	expect(await orgRead(["PLATFORM_LOGO"])).toEqual([]);
	const response = await logo();
	expect(response.headers.get("content-type")).toBe("image/svg+xml");
	expect(await response.text()).not.toBe(svg);
	expect((await shellBranding()).smallLogo).toBeNull();
});

test("invalid images are rejected and non-admins cannot write", async () => {
	for (const bad of [
		"https://example.com/logo.png",
		"data:text/html;base64,PGI+aGk8L2I+",
		"data:image/png;base64,",
		`data:image/png;base64,${Buffer.alloc(600 * 1024).toString("base64")}`,
	])
		expect(
			(await orgPut({ type: "platformLogo", platformLogo: bad })).status,
		).toBe(400);
	expect(
		(await orgPut({ type: "platformLogo", platformLogo: png }, member.cookie))
			.status,
	).toBe(403);
	expect(
		(
			await settings(
				"organizations",
				orgRid,
				"",
				"DELETE",
				{ settingNames: ["PLATFORM_LOGO"] },
				member.cookie,
			)
		).status,
	).toBe(403);
	expect(await orgRead(["PLATFORM_LOGO"])).toEqual([]);
});

test("a saved logo is written to postgres", async () => {
	await orgPut({ type: "platformLogo", platformLogo: png });
	const { pg } = server;
	const rows = await new Bun.SQL(
		pg,
	)`select value from kv where namespace = 'workspace-settings' and key = 'state'`;
	expect(JSON.stringify(rows[0].value).includes(png.slice(0, 40))).toBe(true);
});

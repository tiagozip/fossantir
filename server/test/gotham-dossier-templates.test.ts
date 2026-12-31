import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json" } });

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_dossier_templates", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "dossier-templates-pass",
	});
	cookie = (await login(server.origin, "admin", "dossier-templates-pass")).cookie;
	const product = await call("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) });
	expect(product.ok).toBe(true);
}, 240_000);

afterAll(async () => {
	await server?.stop();
});

test("home lists templates so they can be reopened, edited, filtered and trashed", async () => {
	const template = await call("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title: "Weekly brief template", template: true, content: [{ type: "h1", spans: [{ text: "Weekly brief" }] }], objects: [] }),
	}).then((r) => r.json());
	await call("/gotham/api/v1/dossiers", { method: "POST", body: JSON.stringify({ title: "Case notes", content: [{ type: "p", spans: [] }], objects: [] }) });
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const openHome = () => page.goto(`${server.origin}/workspace/dossier`, { waitUntil: "domcontentloaded", timeout: 90_000 });
		await openHome();
		const templates = page.getByRole("list", { name: "Templates" });
		await templates.getByRole("button", { name: /^Weekly brief template/ }).waitFor();
		expect(await templates.getByRole("button", { name: /^Case notes/ }).count()).toBe(0);
		const filter = page.getByRole("textbox", { name: "Filter dossiers by title" });
		await filter.fill("case");
		await templates.waitFor({ state: "hidden" });
		await filter.fill("weekly");
		await templates.getByRole("button", { name: /^Weekly brief template/ }).click();
		const editor = page.getByLabel("Dossier text");
		await editor.waitFor();
		expect(new URL(page.url()).searchParams.get("dossier")).toBe(template.id);
		await editor.locator("h1").click();
		await page.keyboard.press("End");
		await page.keyboard.type(" for the region");
		await page.keyboard.press("ControlOrMeta+s");
		await page.getByText("Saved", { exact: true }).waitFor();
		const stored = await call(`/gotham/api/v1/dossiers/${encodeURIComponent(template.id)}`).then((r) => r.json());
		expect(stored.template).toBe(true);
		expect(stored.content[0].spans[0].text).toBe("Weekly brief for the region");
		await openHome();
		await page.getByRole("button", { name: "More ways to create" }).click();
		await page.getByRole("menuitem", { name: "New dossier from template…" }).click();
		await page.getByRole("dialog", { name: "Choose a template" }).getByRole("button", { name: /^Weekly brief template/ }).click();
		await editor.getByText("Weekly brief for the region").waitFor();
		await openHome();
		await templates.getByRole("button", { name: "Move Weekly brief template to the trash" }).click();
		await templates.waitFor({ state: "hidden" });
		const listed = (await call("/gotham/api/v1/dossiers").then((r) => r.json())).data as { id: string }[];
		expect(listed.some((d) => d.id === template.id)).toBe(false);
	} finally {
		await browser.close();
	}
}, 240_000);

import { chromium } from "playwright";
import { capToken } from "../cap-token.cjs";

const origin = process.env.ORIGIN ?? "http://localhost:6610";
const password = process.env.FOSSANTIR_ADMIN_PASSWORD ?? "";
const shot = process.env.SHOT_DIR ?? ".";
for (let i = 0; i < 300; i++) {
	const ok = await fetch(`${origin}/login/methods`).then((r) => r.ok, () => false);
	if (ok) break;
	await new Promise((r) => setTimeout(r, 200));
}
const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_PATH,
});
const page = await browser.newPage();
const tag = Date.now().toString(36);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const login = await page.request.post(`${origin}/login/password`, {
	headers: { origin },
	data: { capToken: await capToken(origin), username: "admin", password },
});
if (!login.ok()) throw new Error(`login ${login.status()}`);
await page.request.post(`${origin}/fossantir/api/admin/users`, {
	headers: { origin },
	data: { username: `member-${tag}`, password: "member password 1" },
});
await page.goto(`${origin}/workspace/fossantir-access`);
await page.getByRole("tab", { name: "Organizations" }).click();
await page.getByLabel("New organization").fill(`Acme ${tag}`);
await page.getByRole("button", { name: "Create organization" }).click();
const row = page.locator("tr", { hasText: `Acme ${tag}` });
await row.waitFor();
await row.getByRole("button", { name: "Edit members" }).click();
await page.getByLabel(new RegExp(`member-${tag}`)).check({ force: true });
await page.getByRole("button", { name: "Save members" }).click();
await row.filter({ hasText: `member-${tag}` }).waitFor();
await page.screenshot({ path: `${shot}/organizations.png`, fullPage: true });
const listed = await page.request.get(`${origin}/fossantir/api/organizations`);
const body = await listed.json();
const acme = body.organizations.find((o) => o.name === `Acme ${tag}`);
console.log(JSON.stringify({ acmeMembers: acme?.members.length, errors }));
await browser.close();
if (acme?.members.length !== 1 || errors.length) process.exit(1);

import { chromium } from "playwright-core";
import { login } from "../../server/test/auth-server";

const [origin = "http://localhost:5173", username = "admin", password = "", imagePath = "", shot = ""] = process.argv.slice(2);
const { cookie } = await login(origin, username, password);
if (imagePath) {
	const upload = await fetch(`${origin}/avatars/api/users/me`, { method: "PUT", headers: { cookie, origin }, body: await Bun.file(imagePath).arrayBuffer() });
	console.log("upload", upload.status, await upload.text());
}
const browser = await chromium.launch({ headless: true });
try {
	const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
	await context.addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice("FOSSANTIR_SESSION=".length), url: origin }]);
	const page = await context.newPage();
	const requests: string[] = [];
	page.on("response", (r) => {
		if (/\/avatars\/api\/|\/picture/.test(r.url())) requests.push(`${r.status()} ${new URL(r.url()).pathname}`);
	});
	await page.goto(`${origin}/workspace/compass`);
	await page.waitForTimeout(12_000);
	const images = await page.evaluate(() =>
		[...document.querySelectorAll("img")]
			.filter((img) => img.src.includes("/avatars/api/"))
			.map((img) => ({ className: img.className, loaded: img.naturalWidth > 0 })),
	);
	console.log(JSON.stringify({ images, requests }, null, 1));
	if (shot) await page.screenshot({ path: shot });
} finally {
	await browser.close();
}

import { expect, test } from "bun:test";
import { login } from "./auth-server";

const origin = process.env.MAVERICK_STATES_ORIGIN;

test.skipIf(!origin)("image load failure offers retry and distinguishes a successful empty result", async () => {
	if (!origin) return;
	const { chromium } = await import("playwright");
	const { cookie } = await login(origin, "admin", process.env.FOSSANTIR_ADMIN_PASSWORD ?? "maverick-states-local");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice(cookie.indexOf("=") + 1), url: origin }]);
		const endpoint = "**/api/v2/ontologies/fossantir/objects/*?pageSize=*";
		await page.route(endpoint, (route) => route.fulfill({ status: 503 }));
		await page.goto(`${origin}/workspace/maverick`);
		await page.getByText("Could not load images", { exact: true }).waitFor();
		expect(await page.getByRole("status", { name: "Loading images" }).count()).toBe(0);
		const gate = Promise.withResolvers<void>();
		await page.unroute(endpoint);
		await page.route(endpoint, async (route) => {
			await gate.promise;
			await route.fulfill({ json: { data: [] } });
		});
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await page.getByRole("status", { name: "Loading images" }).waitFor();
		gate.resolve();
		await page.getByText("No image selected", { exact: true }).waitFor();
		expect(await page.getByText("Could not load images", { exact: true }).count()).toBe(0);
		expect(await page.getByText("No images available.", { exact: true }).count()).toBe(1);
	} finally {
		await browser.close();
	}
});

const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { capToken } = require("../cap-token.cjs");

(async () => {
	const browser = await chromium.launch();
	try {
		const base = process.env.BASE ?? "http://localhost:5525";
		const context = await browser.newContext();
		if (process.env.FOSSANTIR_ADMIN_PASSWORD) {
			const login = await context.request.post(`${base}/login/password`, {
				headers: { origin: base },
				data: {
					capToken: await capToken(base),
					username: process.env.FOSSANTIR_ADMIN_USERNAME ?? "admin",
					password: process.env.FOSSANTIR_ADMIN_PASSWORD,
				},
			});
			assert.ok(login.ok());
		}
		const page = await context.newPage();
		const errors = [];
		const handshakes = [];
		const frames = [];
		const client = await page.context().newCDPSession(page);
		await client.send("Network.enable");
		client.on("Network.webSocketHandshakeResponseReceived", (event) =>
			handshakes.push(event.response.status),
		);
		page.on("console", (msg) => {
			if (msg.type() === "error") errors.push(msg.text());
		});
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("websocket", (ws) => {
			console.log("socket", ws.url());
			ws.on("socketerror", (error) => errors.push(error));
			ws.on("framereceived", (frame) => frames.push(frame.payload));
		});
		page.on("response", (response) => {
			if (response.url().includes("/comments/"))
				console.log("comments", response.status(), response.url());
		});
		await page.goto(
			`${base}/workspace/hubble/exploration?objectId=ri.phonograph2-objects.main.object.orders.20&objectTypeRid=ri.ontology.main.object-type.orders`,
		);
		await page.waitForTimeout(10000);
		await page
			.getByRole("button", { name: "View comments", exact: true })
			.click();
		await page.waitForTimeout(3000);
		const text = `comments websocket check ${Date.now()}`;
		await page.locator('[contenteditable="true"]').fill(text);
		const posted = page.waitForResponse(
			(response) =>
				response.url().includes("/comments/api/") &&
				response.url().endsWith("/comments") &&
				response.request().method() === "POST",
		);
		await page.getByRole("button", { name: "Post", exact: true }).click();
		assert.equal((await posted).status(), 200);
		await page.getByText(text, { exact: true }).waitFor();
		await page.reload();
		await page.waitForTimeout(8000);
		await page
			.getByRole("button", { name: "View comments", exact: true })
			.click();
		await page.getByText(text, { exact: true }).waitFor();
		if (!process.env.BASELINE) assert.ok(handshakes.length >= 2);
		assert.ok(
			handshakes.every(
				(status) => status === (process.env.BASELINE ? 200 : 101),
			),
		);
		if (!process.env.BASELINE)
			assert.ok(frames.some((frame) => JSON.parse(frame).type === "created"));
		assert.equal(
			(
				await page.request.get(
					`${base}/comments/ws/subscriptions`,
				)
			).status(),
			process.env.BASELINE ? 200 : 426,
		);
		const unexpected = errors.filter(
			(error) =>
				!(
					process.env.BASELINE &&
					error.includes("Unexpected response code: 200")
				) &&
				!error.includes("could not resolve SmartProfilePicture props") &&
				!error.includes("Permissions policy violation: unload") &&
				!error.includes("useEventCallback") &&
				!error.includes(
					"Cannot read properties of undefined (reading 'ri.foundry.main.dataset.orders')",
				),
		);
		assert.deepEqual(unexpected, []);
		console.log("verified UI comment post and reload", {
			text,
			handshakes,
			baseline: Boolean(process.env.BASELINE),
		});
		console.log("errors", [
			...new Set(errors.map((error) => error.split("\n")[0])),
		]);
	} finally {
		await browser.close();
	}
})().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});

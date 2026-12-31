const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { capToken } = require("../cap-token.cjs");

const base = process.env.BASE ?? "http://localhost:5173";
const username = process.env.FOSSANTIR_ADMIN_USERNAME ?? "admin";
const password = process.env.FOSSANTIR_ADMIN_PASSWORD ?? "";
const dataset = "ri.foundry.main.dataset.orders";

(async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({
			viewport: { width: 1600, height: 1000 },
		});
		const login = await context.request.post(`${base}/login/password`, {
			headers: { origin: base },
			data: { capToken: await capToken(base), username, password },
		});
		assert.equal(login.status(), 200);
		const created = await (
			await context.request.post(
				`${base}/eddie/api/pipelines-v2/create-with-initial-display`,
				{
					headers: { origin: base },
					data: {
						createRequest: {
							name: "Lineage socket",
							parentFolder: "ri.compass.main.folder.proj-demo",
						},
					},
				},
			)
		).json();
		const rid = created.pipeline.rid;
		const sandbox = created.initialSandbox.id;
		const push = await context.request.post(
			`${base}/eddie/api/pipelines-v2/${rid}/sandboxes/${sandbox}/push`,
			{
				headers: { origin: base },
				data: {
					message: "target",
					snapshot: {
						transforms: [],
						targets: [
							{
								id: "orders",
								target: { type: "dataset", dataset: { datasetRid: dataset } },
							},
						],
						groups: [],
						outputs: [],
						arguments: {},
					},
				},
			},
		);
		assert.equal(push.status(), 200);
		const page = await context.newPage();
		const errors = [];
		const closes = [];
		const replies = [];
		await page.route("**/*", (route) =>
			new URL(route.request().url()).hostname === "localhost"
				? route.continue()
				: route.abort(),
		);
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text());
			if (message.text().includes("Error loading builder pipeline"))
				errors.push(message.text());
		});
		page.on("websocket", (socket) => {
			if (!socket.url().includes("/monocle/ws/graphql")) return;
			socket.on("framereceived", (frame) => replies.push(frame.payload));
			socket.on("close", () => closes.push(socket.url()));
		});
		await page.goto(`${base}/workspace/monocle/builder/${rid}/${sandbox}`);
		await page.getByText("orders", { exact: true }).first().waitFor();
		await page.waitForTimeout(3000);
		assert.deepEqual(closes, []);
		assert.deepEqual(
			errors.filter((error) => !error.includes("HTTP/1")),
			[],
		);
		console.log("ok", rid, replies.length);
	} finally {
		await browser.close();
	}
})();

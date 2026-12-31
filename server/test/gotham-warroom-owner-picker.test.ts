import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("choosing the current task owner does not write or log an assignment", async () => {
	const build = await Bun.build({ entrypoints: [new URL("server/test/fixtures/warroom-flows.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing War Room assets");
	const blueprint = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const people = [
		{ id: "val", username: "val", displayName: "Val Ortiz" },
		{ id: "cam", username: "cam", displayName: "Cam Rivera" },
	];
	const room = {
		id: "room-1", title: "Repair review", status: "active", objects: [], members: [], log: [] as { text: string }[],
		createdAt: "2026-01-01", updatedAt: "2026-01-01",
		tasks: [{ id: "t1", text: "Check pump", owner: "val", done: false }],
	};
	let writes = 0;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.route("**/*", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/operation") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html><head><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: blueprint + css });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: people[0] });
			if (path === "/gotham/api/users/resolve") return route.fulfill({ json: { data: Object.fromEntries(people.map((person) => [person.id, person])) } });
			if (path === "/gotham/api/users") return route.fulfill({ json: { data: people } });
			if (path === "/gotham/api/v1/rooms") return route.fulfill({ json: { data: [room] } });
			if (path === "/gotham/api/v1/rooms/room-1") {
				if (request.method() === "PUT") {
					writes++;
					Object.assign(room, request.postDataJSON());
				}
				return route.fulfill({ json: room });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/operation?room=room-1");
		const tasks = page.getByRole("button", { name: "Tasks", exact: true });
		await tasks.click({ timeout: 30_000 }).catch(async (error) => {
			throw new Error(`${error}\n${errors.join("\n")}\n${await page.locator("body").innerText()}`);
		});
		const ownerButton = page.getByRole("button", { name: "Owner Val Ortiz", exact: true });
		await ownerButton.click();
		const search = page.getByRole("combobox", { name: "Assign to" });
		await search.fill("Val");
		await page.getByRole("option", { name: /Val Ortiz/ }).click();
		await page.getByRole("button", { name: "Log", exact: true }).click();
		expect(await page.getByText("Check pump assigned to Val Ortiz", { exact: true }).count()).toBe(0);
		await page.waitForTimeout(500);
		expect(writes).toBe(0);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await ownerButton.click();
		await search.fill("Cam");
		const saved = page.waitForResponse((response) => response.url().endsWith("/rooms/room-1") && response.request().method() === "PUT");
		await page.getByRole("option", { name: /Cam Rivera/ }).click();
		await saved;
		expect(writes).toBe(1);
		expect(room.tasks[0].owner).toBe("cam");
		expect(room.log.map((entry) => entry.text)).toEqual(["Check pump assigned to Cam Rivera"]);
	} finally {
		await browser.close();
	}
});

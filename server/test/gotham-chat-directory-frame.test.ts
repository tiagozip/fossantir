import { expect, test } from "bun:test";
import { chromium } from "playwright";

const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
if (!build.success) throw new AggregateError(build.logs, "Gotham build failed");
const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
const css = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
const blueprint = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();

test("chat directory pickers fit a short compact viewport", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
		const people = Array.from({ length: 12 }, (_, index) => ({ id: `person-${index}`, displayName: `Analyst ${index}`, username: `analyst${index}`, email: `analyst${index}@example.test`, initials: "A" }));
		let selected = ["user", ...people.slice(0, 7).map((person) => person.id)];
		const updates: Record<string, unknown>[] = [];
		await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
		await page.route("http://localhost:8928/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><meta charset="utf-8"><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>' });
			if (path === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: `${blueprint}\n${css}` });
			if (path === "/gotham/api/v1/channels" && route.request().method() === "GET") return route.fulfill({ json: { data: [{ id: "general", name: "General", kind: "channel", members: selected }] } });
			if (path === "/gotham/api/v1/channels" && route.request().method() === "POST") return route.fulfill({ json: { id: "dm", ...route.request().postDataJSON() } });
			if (path === "/gotham/api/v1/channels/general" && route.request().method() === "PUT") {
				const body = route.request().postDataJSON();
				updates.push(body);
				selected = body.members;
				return route.fulfill({ json: { id: "general", name: "General", kind: "channel", ...body } });
			}
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "user", displayName: "User", initials: "U", isAdmin: true } });
			if (path === "/gotham/api/users") return route.fulfill({ json: { data: people } });
			if (path === "/gotham/api/users/resolve") return route.fulfill({ json: { data: Object.fromEntries(people.map((person) => [person.id, person])) } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8928/workspace/gothamChatApp");
		await page.locator(".gx-ch-room").waitFor();
		if (await page.locator(".gx-ch-panel").count()) await page.getByRole("button", { name: "Close panel" }).click();
		await page.getByRole("button", { name: "New direct message", exact: true }).click();
		await page.getByRole("combobox", { name: "Message a person" }).click();
		const directPopup = page.locator(".gx-ch-directory-popover .bp6-popover-content");
		await directPopup.getByText("Analyst 11", { exact: true }).waitFor();
		const directBox = await directPopup.boundingBox();
		if (!directBox) throw new Error("Direct message picker missing");
		expect(directBox.y).toBeGreaterThanOrEqual(0);
		expect(directBox.y + directBox.height).toBeLessThanOrEqual(200);
		await directPopup.getByText("Analyst 0", { exact: true }).click();
		await page.locator(".gx-ch-directory-popover").waitFor({ state: "hidden" });
		await page.locator(".gx-ch-row").filter({ hasText: "General" }).click();
		await page.getByRole("button", { name: "Members", exact: true }).click();
		await page.getByRole("button", { name: "Manage members", exact: true }).click();
		await page.locator(".gx-users-input input").click();
		const membersPopup = page.locator(".gx-ch-directory-popover .bp6-popover-content");
		await membersPopup.getByText("Analyst 11", { exact: true }).waitFor();
		const membersBox = await membersPopup.boundingBox();
		if (!membersBox) throw new Error("Members picker missing");
		expect(membersBox.y).toBeGreaterThanOrEqual(0);
		expect(membersBox.y + membersBox.height).toBeLessThanOrEqual(200);
		expect(await membersPopup.getByText("Analyst 7", { exact: true }).isVisible()).toBe(true);
		await membersPopup.getByText("Analyst 7", { exact: true }).click();
		await page.getByRole("button", { name: "Save members", exact: true }).click();
		expect(updates.at(-1)).toMatchObject({ members: expect.arrayContaining(["person-7"]) });
	} finally {
		await browser.close();
	}
});

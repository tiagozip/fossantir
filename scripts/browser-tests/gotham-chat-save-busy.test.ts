import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const channel = { id: "fixture-room", name: "General", kind: "channel", members: ["states"], createdBy: "states", createdAt: "2025-01-01T00:00:00Z" };

const holdWrite = async (page: Parameters<Parameters<typeof withChatStatePage>[1]>[0]) => {
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route("**/gotham/api/v1/channels", (route) => route.fulfill({ json: { data: [channel] } }));
	await page.route("**/gotham/api/v1/channels/fixture-room", async (route) => {
		if (route.request().method() !== "PUT") return route.fallback();
		await gate;
		return route.fulfill({ json: { ...channel, ...(route.request().postDataJSON() as object) } });
	});
	return release;
};

test("the rename Save button exposes a busy state while writing", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		const release = await holdWrite(page);
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("button", { name: "General" }).first().waitFor();
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Rename channel" }).click();
		const dialog = page.getByRole("dialog", { name: "Rename channel" });
		const save = dialog.getByRole("button", { name: "Save", exact: true });
		await dialog.getByRole("textbox", { name: "Channel name" }).fill("Logistics");
		expect(await save.getAttribute("aria-busy")).toBeNull();
		await save.click();
		await page.waitForFunction(() => document.querySelector(".bp6-dialog button[type=submit]")?.getAttribute("aria-busy") === "true");
		expect(await save.getAttribute("aria-busy")).toBe("true");
		release();
		await dialog.waitFor({ state: "hidden" });
	});
}, 180_000);

test("Save members exposes a busy state while writing", async () => {
	await withChatStatePage({ width: 1280, height: 800 }, async (page) => {
		const release = await holdWrite(page);
		await page.goto("http://localhost:8930/workspace/gothamChatApp");
		await page.getByRole("button", { name: "General" }).first().waitFor();
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Manage members" }).click();
		const dialog = page.getByRole("dialog", { name: "Manage members" });
		const save = dialog.getByRole("button", { name: "Save members" });
		await save.waitFor();
		expect(await save.getAttribute("aria-busy")).toBeNull();
		await save.click();
		await page.waitForFunction(() => [...document.querySelectorAll(".bp6-dialog button")].some((b) => b.textContent?.includes("Save members") && b.getAttribute("aria-busy") === "true"));
		expect(await save.getAttribute("aria-busy")).toBe("true");
		release();
		await dialog.waitFor({ state: "hidden" });
	});
}, 180_000);

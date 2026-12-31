import { expect, test } from "bun:test";
import { withChatStatePage } from "./gotham-chat-state-fixture";

const origin = "http://localhost:8930";

test("channel selection and rename dialog preserve focus and cancellation state", async () => {
	await withChatStatePage({ width: 1094, height: 667 }, async (page) => {
		const seedChannels = [
			{ id: "general", name: "General", kind: "channel", members: ["states"], createdAt: "2025-01-01T00:00:00Z" },
			{ id: "facilities", name: "Facilities", kind: "channel", members: ["states"], createdAt: "2025-01-01T00:00:00Z" },
		];
		let channelLoads = 0;
		let retrying = false;
		await page.route("**/gotham/api/v1/channels", async (route) => {
			if (route.request().method() !== "GET") return route.fallback();
			channelLoads++;
			if (!retrying) return route.fulfill({ status: 503, json: {} });
			return route.fulfill({ json: { data: seedChannels } });
		});
		await page.goto(`${origin}/workspace/gothamChatApp`);
		await page.getByRole("alert").getByText("Chat failed to load", { exact: true }).waitFor();
		retrying = true;
		await page.getByRole("button", { name: "Try again" }).click();
		await page.getByRole("button", { name: "General", exact: true }).waitFor();
		expect(channelLoads).toBeGreaterThanOrEqual(2);
		const general = page.getByRole("button", { name: "General", exact: true });
		const facilities = page.getByRole("button", { name: "Facilities", exact: true });
		await general.waitFor();
		await general.focus();
		await general.press("Enter");
		expect(await general.getAttribute("class")).toContain("gx-active");
		expect(await general.getAttribute("aria-current")).toBe("page");
		await facilities.focus();
		await facilities.press("Enter");
		expect(await facilities.getAttribute("class")).toContain("gx-active");
		expect(await facilities.getAttribute("aria-current")).toBe("page");
		expect(await general.getAttribute("aria-current")).toBeNull();
		expect(await general.getAttribute("class")).not.toContain("gx-active");
		let renames = 0;
		let releaseSlowRename: (() => void) | undefined;
		await page.route("**/gotham/api/v1/channels/*", async (route) => {
			if (route.request().method() !== "PUT") return route.fallback();
			renames++;
			if (renames === 1) return route.fulfill({ status: 503, json: {} });
			const patch = route.request().postDataJSON() as { name?: string; topic?: string };
			if (patch.name === "Delayed name") {
				await new Promise<void>((resolve) => {
					releaseSlowRename = resolve;
				});
			}
			return route.fulfill({ json: { ...seedChannels[1], ...patch } });
		});
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Rename channel" }).click();
		const input = page.getByRole("textbox", { name: "Channel name" });
		await input.waitFor();
		expect(await input.evaluate((element: Element) => element === document.activeElement)).toBe(true);
		await input.fill("");
		expect(await page.getByRole("button", { name: "Save", exact: true }).isDisabled()).toBe(true);
		await input.fill("Retry name");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await page.getByRole("alert").getByText("Could not save changes. Try again.", { exact: true }).waitFor();
		expect(await input.inputValue()).toBe("Retry name");
		expect(await input.isEnabled()).toBe(true);
		expect(renames).toBe(1);
		await input.fill("Uncommitted name");
		await input.press("Escape");
		await input.waitFor({ state: "hidden" });
		expect(await page.getByRole("button", { name: "Facilities", exact: true }).count()).toBe(1);
		expect(await page.getByRole("button", { name: "Uncommitted name", exact: true }).count()).toBe(0);
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Rename channel" }).click();
		await input.fill("Operations room");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await input.waitFor({ state: "hidden" });
		expect(renames).toBe(2);
		await page.getByRole("button", { name: "Operations room", exact: true }).waitFor();
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Rename channel" }).click();
		await input.fill("Delayed name");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Edit topic" }).click();
		const topic = page.getByRole("textbox", { name: "Topic" });
		await topic.fill("New topic remains open");
		releaseSlowRename?.();
		await page.waitForTimeout(100);
		expect(await topic.inputValue()).toBe("New topic remains open");
		expect(await topic.isVisible()).toBe(true);
		await topic.press("Escape");
		await topic.waitFor({ state: "hidden" });
		await page.mouse.click(700, 400);
		for (const menu of ["Edit", "View", "Window"]) {
			const trigger = page.getByRole("main").getByRole("button", { name: menu, exact: true });
			await trigger.focus();
			await trigger.press("Enter");
			const popupMenu = page.getByRole("menu").filter({ has: page.getByRole("menuitem", { name: menu === "Edit" ? "New channel" : menu === "View" ? "Hide sidebar" : "Copy link", exact: true }) });
			await popupMenu.waitFor();
			await popupMenu.getByRole("menuitem").first().focus();
			await page.keyboard.press("Escape");
			await popupMenu.waitFor({ state: "hidden" });
			expect(await trigger.evaluate((element: Element) => element === document.activeElement)).toBe(true);
		}
		const editTrigger = page.getByRole("main").getByRole("button", { name: "Edit", exact: true });
		await editTrigger.click();
		await page.getByRole("menuitem", { name: "Rename channel", exact: true }).last().click();
		await input.waitFor();
		await page.waitForTimeout(400);
		expect(await input.evaluate((element: Element) => element === document.activeElement)).toBe(true);
		await input.press("Escape");
		await input.waitFor({ state: "hidden" });
		await page.mouse.click(700, 400);
		let memberWrites = 0;
		await page.route("**/gotham/api/v1/channels/facilities", async (route: { request: () => { method: () => string; postDataJSON: () => unknown }; fulfill: (response: { json: unknown; status?: number }) => Promise<void> }) => {
			if (route.request().method() !== "PUT") return route.fulfill({ status: 405, json: {} });
			const patch = route.request().postDataJSON() as { members?: string[] };
			memberWrites++;
			return route.fulfill(memberWrites === 1 ? { status: 503, json: {} } : { json: { ...seedChannels[1], ...patch } });
		});
		await page.getByRole("button", { name: "Channel actions" }).click();
		await page.getByRole("menuitem", { name: "Manage members" }).click();
		const members = page.getByRole("dialog", { name: "Manage members" });
		await members.waitFor();
		await members.getByRole("button", { name: "Save members" }).click();
		await members.getByRole("alert").getByText("Could not save members. Try again.", { exact: true }).waitFor();
		expect(await members.isVisible()).toBe(true);
		expect(memberWrites).toBe(1);
		await members.getByRole("button", { name: "Save members" }).click();
		await members.waitFor({ state: "hidden" });
		expect(memberWrites).toBe(2);
	});
}, 60_000);

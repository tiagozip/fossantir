import { expect, test } from "bun:test";
import { chromium } from "playwright";

const stylesheet = new URL("../../web/gotham/gotham.css", import.meta.url);

test("styles the shell search field with recessed fill, glyph divider and muted icon", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark">
			<header><button class="gx-bar-logo"><img class="gx-logo" alt=""></button><form class="gx-bar-search">
				<svg class="gx-icon" width="16" height="16"></svg>
				<div class="bp6-input-group"><input class="bp6-input" placeholder="Search" aria-label="Search"></div>
			</form></header>
			<header class="gx-bar gx-bar-gaia gx-bar-public"><span class="gx-bar-logo" data-public-mark><img class="gx-logo" alt=""></span></header>
		</body></html>`);
		await page.addStyleTag({ content: await Bun.file(stylesheet).text() });
		const search = page.getByRole("textbox", { name: "Search" });
		const style = await search.evaluate((input) => {
			const group = input.closest(".bp6-input-group");
			const form = input.closest("form");
			const icon = form?.querySelector(".gx-icon");
			if (!group || !form || !icon) throw new Error("Search must have an input group, form and icon");
			return {
				bg: getComputedStyle(form).backgroundColor,
				divider: getComputedStyle(group).borderLeftWidth,
				outline: getComputedStyle(form).borderTopColor,
				textInset: getComputedStyle(input).paddingLeft,
				iconSize: `${getComputedStyle(icon).width}x${getComputedStyle(icon).height}`,
				iconColor: getComputedStyle(icon).color,
				placeholder: getComputedStyle(input, "::placeholder").color,
			};
		});
		expect(style).toEqual({
			bg: "rgb(22, 27, 32)",
			divider: "1px",
			outline: "rgb(64, 72, 84)",
			textInset: "6px",
			iconSize: "14pxx14px",
			iconColor: "rgb(143, 153, 168)",
			placeholder: "rgb(115, 128, 145)",
		});
		const publicMark = page.locator("[data-public-mark]");
		expect(await publicMark.evaluate((mark) => {
			const image = mark.querySelector("img");
			if (!image) throw new Error("Public bar must have a mark");
			return [getComputedStyle(image).width, getComputedStyle(mark).paddingLeft, getComputedStyle(mark).paddingRight];
		})).toEqual(["20px", "14px", "12px"]);
		const form = page.locator(".gx-bar-search");
		for (const [app, width, height, fill, outline, marginTop] of [
			["gaia", "120px", "20px", "rgb(17, 20, 23)", "rgb(61, 64, 67)", "-2px"],
			["chat", "120px", "20px", "rgb(17, 20, 23)", "rgb(61, 64, 67)", "-2px"],
			["graph", "140px", "24px", "rgb(22, 27, 32)", "rgb(64, 72, 84)", "0px"],
		]) {
			await form.evaluate((element, app) => {
				const header = element.parentElement;
				if (!header) throw new Error("Search must have a container");
				header.className = `bp6-dark gx-bar gx-bar-${app}`;
			}, app);
			expect(await form.evaluate((element) => {
				const style = getComputedStyle(element);
				return [style.width, style.height, style.backgroundColor, style.borderTopColor, style.marginTop];
			}), String(app)).toEqual([width, height, fill, outline, marginTop]);
			expect(await form.locator(".bp6-input-group").evaluate((element) => [getComputedStyle(element).borderLeftWidth, getComputedStyle(element).borderLeftColor]), String(app)).toEqual(["1px", app === "gaia" ? "rgba(0, 0, 0, 0)" : "rgb(56, 62, 71)"]);
			expect(await form.evaluate((element) => getComputedStyle(element).columnGap), String(app)).toBe(app === "gaia" ? "0px" : "8px");
			expect(await page.locator("button .gx-logo").evaluate((mark) => getComputedStyle(mark).width), String(app)).toBe(app === "gaia" ? "17px" : "20px");
			expect(await search.evaluate((input) => getComputedStyle(input, "::placeholder").transform), String(app)).toBe(app === "gaia" ? "matrix(1, 0, 0, 1, 0, 3)" : "none");
			if (app === "gaia") expect(await form.evaluate((element) => getComputedStyle(element).boxShadow)).toBe("rgb(32, 36, 40) 0px 1px 0px 0px");
		}
		await form.evaluate((element) => { if (element.parentElement) element.parentElement.className = "bp6-dark gx-bar gx-bar-chat"; });
		expect(await form.evaluate((element) => getComputedStyle(element).boxShadow)).toBe("rgb(48, 52, 56) 0px 1px 0px 0px");
		await search.focus();
		expect(await form.evaluate((element) => getComputedStyle(element).boxShadow)).toBe("rgba(76, 144, 240, 0.6) 0px 0px 0px 2px");
		await page.emulateMedia({ forcedColors: "active" });
		expect(await form.evaluate((element) => getComputedStyle(element).boxShadow)).toBe("none");
		expect(await form.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
		expect(await form.evaluate((element) => getComputedStyle(element).outlineWidth)).toBe("2px");
		await search.blur();
		expect(await form.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
	} finally {
		await browser.close();
	}
});

import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FollowCursor } from "../../web/gotham/gaia-follow-cursor";

test("the follower cue matches the native frame samples and leaves the map layout unchanged", async () => {
	const css = await Bun.file(`${import.meta.dir}/../../web/gotham/gaia-follow-frame.css`).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({viewport: {width: 854, height: 480}});
		await page.setContent(`<style>${css} body {margin:0} .gx-map-area {height:480px;position:relative}</style><div class="gx-gaia"><section class="gx-map-area"><section class="gaia-follow"><output>Following Ada</output><button>Leave Follow Along</button></section>${renderToStaticMarkup(createElement("svg", { width: 320, height: 240 }, createElement(FollowCursor, { p: { width: 320, height: 240, project: () => [319, 239] }, lon: 1, lat: 2, name: "Ada" })))}</section></div>`);
		expect(await page.locator(".gx-follow-cursor path").evaluate(node => getComputedStyle(node).fill)).toBe("rgb(43, 223, 206)");
		const label = page.locator(".gx-follow-cursor-label");
		expect(await label.textContent()).toBe("Ada");
		expect(await label.evaluate(node => {
			const bounds = node.getBoundingClientRect();
			const svg = node.closest("svg")?.getBoundingClientRect();
			return !!svg && bounds.left >= svg.left && bounds.top >= svg.top && bounds.right <= svg.left + 315 && bounds.bottom <= svg.top + 239 && getComputedStyle(node).pointerEvents === "none";
		})).toBe(true);
		const box = page.locator(".gx-map-area");
		const rect = await box.boundingBox();
		const frame = () => box.evaluate(element => {
			const edge = getComputedStyle(element, "::after");
			const bar = getComputedStyle(element.querySelector(".gaia-follow") as Element);
			return [edge.content, edge.borderTopWidth, edge.borderTopColor, edge.pointerEvents, bar.top, bar.backgroundColor];
		});
		expect((await frame())[0]).toBe("none");
		await page.locator(".gx-gaia").evaluate(element => element.setAttribute("data-following", "true"));
		expect((await frame()).slice(1)).toEqual(["3px", "rgb(66, 132, 230)", "none", "0px", "rgb(41, 99, 204)"]);
		expect(await box.boundingBox()).toEqual(rect);
		const leave = page.getByRole("button", {name:"Leave Follow Along"});
		expect(await leave.evaluate(node => getComputedStyle(node).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
		await leave.hover();
		expect(await leave.evaluate(node => getComputedStyle(node).backgroundColor)).toBe("rgb(57, 67, 77)");
		await page.emulateMedia({forcedColors: "active"});
		expect((await frame())[1]).toBe("3px");
		expect(await page.locator(".gx-follow-cursor path").evaluate(node => {
			const cursor = getComputedStyle(node);
			const probe = document.createElement("span");
			probe.style.cssText = "forced-color-adjust:none;color:Highlight;background-color:CanvasText";
			document.body.append(probe);
			const system = getComputedStyle(probe);
			const result = [cursor.fill === system.color, cursor.stroke === system.backgroundColor, cursor.pointerEvents];
			probe.remove();
			return result;
		})).toEqual([true, true, "none"]);
		expect(await label.evaluate(node => {
			const style = getComputedStyle(node);
			return [style.borderTopStyle, style.borderTopWidth, style.color !== style.backgroundColor, style.pointerEvents];
		})).toEqual(["solid", "1px", true, "none"]);
		await page.mouse.move(0, 100);
		await page.keyboard.press("Tab");
		expect(await leave.evaluate(node => {
			const style = getComputedStyle(node);
			return [document.activeElement === node, style.borderTopStyle, style.borderTopWidth, style.outlineStyle, style.outlineWidth];
		})).toEqual([true, "solid", "1px", "solid", "2px"]);
		await page.setViewportSize({width:320, height:480});
		await page.locator(".gaia-follow output").evaluate(node => { node.textContent = `Following ${"participant".repeat(10)}`; });
		expect(await page.locator(".gaia-follow").evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
		await leave.click({trial:true});
	} finally {
		await browser.close();
	}
}, 240_000);

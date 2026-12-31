import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("typing pulse keeps reduced-motion and forced-color paint in both appearances", async () => {
	const css = await Bun.file("web/gotham/chat.css").text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 480, height: 200 }, reducedMotion: "reduce" });
		await page.setContent(`<html class="bp6-dark"><style>${css}</style><body class="bp6-dark"><output class="gx-ch-typing"><span class="gx-ch-typing-dots"><i></i><i></i><i></i></span></output><output class="gx-ch-typing gx-ch-typing-europa"><span class="gx-ch-typing-dots"><i></i><i></i><i></i></span></output></body></html>`);
		const dots = page.locator(".gx-ch-typing-dots i");
		const paint = () => dots.evaluateAll((nodes) => nodes.map((node) => {
			const style = getComputedStyle(node);
			return { animation: style.animationName, opacity: style.opacity, background: style.backgroundColor };
		}));
		const reduced = await paint();
		expect(reduced.map((dot) => dot.animation)).toEqual(Array(6).fill("none"));
		expect(reduced.map((dot) => dot.opacity)).toEqual(Array(6).fill("1"));
		expect(reduced.map((dot) => dot.background)).toEqual([...Array(3).fill("rgb(143, 153, 168)"), ...Array(3).fill("rgb(214, 216, 218)")]);
		await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
		const canvasText = await page.evaluate(() => {
			const probe = document.createElement("span");
			probe.style.color = "CanvasText";
			document.body.append(probe);
			const color = getComputedStyle(probe).color;
			probe.remove();
			return color;
		});
		expect((await paint()).map((dot) => dot.background)).toEqual(Array(6).fill(canvasText));
		await page.emulateMedia({ forcedColors: "none", reducedMotion: "no-preference" });
		expect((await paint()).map((dot) => dot.animation)).toEqual([...Array(3).fill("gx-ch-dot"), ...Array(3).fill("gx-ch-europa-dot")]);
		await page.emulateMedia({ reducedMotion: "reduce" });
		expect((await paint()).map((dot) => dot.animation)).toEqual(Array(6).fill("none"));
	} finally {
		await browser.close();
	}
}, 60_000);

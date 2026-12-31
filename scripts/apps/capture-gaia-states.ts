import type { Page } from "playwright";
import { gaiaStateCrops } from "./compare-gaia-states";

const labels: Record<string, string> = { additional: "Additional properties", enhancements: "Enhancements", appearance: "Appearance" };

export const captureGaiaStates = async (page: Page, mode: "local" | "isolated" = "local") => {
	await page.mouse.move(900, 400);
	await page.evaluate(() => document.fonts.ready);
	const environment = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scale: visualViewport?.scale ?? 1 }));
	if (environment.width !== 1920 || environment.height !== 1080 || environment.dpr !== 1 || environment.scale !== 1) throw new Error("Gaia state capture requires 1920 × 1080 at DPR 1 and viewport scale 1");
	const controls = [];
	for (const [surface, registration] of Object.entries(gaiaStateCrops)) {
		const button = page.getByRole("button", { name: labels[surface], exact: true });
		if (await button.count() !== 1 || !await button.isVisible()) throw new Error(`Missing visible ${labels[surface]} control`);
		if (await button.getAttribute("aria-expanded") !== "false") throw new Error(`${labels[surface]} must be collapsed`);
		const measured = await button.evaluate((element) => {
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			const font = Array.from(document.fonts).some(face => face.family.replace(/["']/g, "") === "source-sans-pro" && face.status === "loaded");
			const ancestors = [];
			for (let node: Element | null = element; node; node = node.parentElement) ancestors.push(getComputedStyle(node));
			const opaque = ancestors.every(css => Number(css.opacity) === 1 && css.filter === "none");
			const untransformed = ancestors.every(css => css.transform === "none" && css.zoom === "1" && css.scale === "none");
			const unobscured = [0.1, 0.5, 0.9].every(fraction => {
				const hit = document.elementFromPoint(rect.x + rect.width * fraction, rect.y + rect.height / 2);
				return hit === element || !!hit && element.contains(hit);
			});
			return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, fontFamily: style.fontFamily, zoom: style.zoom, font, opaque, unobscured, untransformed };
		});
		if (!measured.opaque || !measured.unobscured) throw new Error(`${labels[surface]} must be opaque and unobscured`);
		if (!measured.untransformed) throw new Error(`${labels[surface]} requires untransformed controls`);
		if (!measured.font || measured.fontFamily.split(",")[0].trim().replace(/["']/g, "") !== "source-sans-pro" || measured.zoom !== "1") throw new Error(`${labels[surface]} requires loaded Source Sans and zoom 1`);
		const [x, y, width, height] = registration[mode];
		if (Math.floor(measured.y) !== y || measured.x > x || measured.x + measured.width < x + width || Math.floor(measured.height) !== height) throw new Error(`${labels[surface]} does not match the ${mode} crop registration`);
		controls.push({ surface, collapsed: true, rect: measured, crop: registration[mode] });
	}
	return { png: await page.screenshot({ type: "png", animations: "disabled" }), metadata: { mode, environment, controls } };
};

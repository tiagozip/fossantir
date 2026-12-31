import { expect, test } from "bun:test";
import { chromium } from "playwright";

const blueprintCss = new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url);
const gothamCss = new URL("../../web/gotham/gotham.css", import.meta.url);

test("sets top bar title emphasis, regular menu weight, flush segment radii and compact mini buttons", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark">
			<div class="gx-shell bp6-dark">
				<header class="gx-bar">
					<button class="bp6-button bp6-minimal gx-bar-seg gx-bar-logo" type="button">Logo</button>
					<div class="gx-bar-seg gx-bar-artifact">
						<span class="gx-artifact-title">Untitled graph</span>
						<button class="bp6-button bp6-minimal gx-bar-mini" aria-pressed="false" type="button">
							<span class="bp6-icon"><svg width="16" height="16"></svg></span>
						</button>
						<button class="bp6-button bp6-minimal gx-bar-mini" aria-pressed="true" type="button">
							<span class="bp6-icon"><svg width="16" height="16"></svg></span>
						</button>
					</div>
					<nav class="gx-bar-menus">
						<button class="bp6-button bp6-minimal gx-bar-menu" type="button"><span class="bp6-button-text">File</span></button>
					</nav>
					<button class="bp6-button bp6-minimal gx-bar-menu gx-bar-share" type="button"><span class="bp6-button-text">Share</span></button>
				</header>
				<header class="gx-bar gx-bar-graph gx-bar-public">
					<div class="gx-bar-seg gx-bar-artifact">
						<h1 class="gx-artifact-title">Shared graph</h1>
					</div>
				</header>
			</div>
		</body></html>`);
		const [bp, gx] = await Promise.all([Bun.file(blueprintCss).text(), Bun.file(gothamCss).text()]);
		await page.addStyleTag({ content: `${bp}\n${gx}` });
		const metrics = await page.evaluate(() => {
			const logo = document.querySelector(".gx-bar-logo") as HTMLElement;
			const title = document.querySelector(".gx-artifact-title") as HTMLElement;
			const menu = document.querySelector(".gx-bar-menus .gx-bar-menu") as HTMLElement;
			const share = document.querySelector(".gx-bar-share") as HTMLElement;
			const [idleMini, starredMini] = [...document.querySelectorAll(".gx-bar-mini")] as HTMLElement[];
			const miniSvg = idleMini.querySelector("svg") as SVGElement;
			const miniBox = idleMini.getBoundingClientRect();
			const publicTitle = document.querySelector(".gx-bar-public h1.gx-artifact-title") as HTMLElement;
			return {
				logoRadius: getComputedStyle(logo).borderRadius,
				menuRadius: getComputedStyle(menu).borderRadius,
				titleWeight: getComputedStyle(title).fontWeight,
				titleColor: getComputedStyle(title).color,
				publicTitleWeight: getComputedStyle(publicTitle).fontWeight,
				publicTitleColor: getComputedStyle(publicTitle).color,
				publicTitleSize: getComputedStyle(publicTitle).fontSize,
				publicTitleMargin: getComputedStyle(publicTitle).marginTop,
				menuWeight: getComputedStyle(menu).fontWeight,
				menuColor: getComputedStyle(menu).color,
				shareWeight: getComputedStyle(share).fontWeight,
				shareColor: getComputedStyle(share).color,
				miniSize: `${Math.round(miniBox.width)}x${Math.round(miniBox.height)}`,
				miniRadius: getComputedStyle(idleMini).borderRadius,
				miniColor: getComputedStyle(idleMini).color,
				starredColor: getComputedStyle(starredMini).color,
				svgSize: `${getComputedStyle(miniSvg).width}x${getComputedStyle(miniSvg).height}`,
			};
		});
		expect(metrics).toEqual({
			logoRadius: "0px",
			menuRadius: "0px",
			titleWeight: "600",
			titleColor: "rgb(246, 247, 249)",
			publicTitleWeight: "600",
			publicTitleColor: "rgb(246, 247, 249)",
			publicTitleSize: "13px",
			publicTitleMargin: "0px",
			menuWeight: "400",
			menuColor: "rgb(246, 247, 249)",
			shareWeight: "400",
			shareColor: "rgb(143, 153, 168)",
			miniSize: "20x20",
			miniRadius: "2px",
			miniColor: "rgb(143, 153, 168)",
			starredColor: "rgb(251, 179, 96)",
			svgSize: "13pxx13px",
		});
	} finally {
		await browser.close();
	}
});

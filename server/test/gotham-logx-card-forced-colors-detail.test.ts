import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import { chromium } from "playwright";

const styles = Promise.all([
	Bun.file(require.resolve("@blueprintjs/core/lib/css/blueprint.css")).text(),
	Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
	Bun.file(new URL("../../web/gotham/logx.css", import.meta.url)).text(),
]);

const imageDifference = (a: Buffer, b: Buffer, direction: "ltr" | "rtl") => {
	const left = PNG.sync.read(a);
	const right = PNG.sync.read(b);
	let different = 0;
	for (let i = 0; i < left.data.length; i += 4) {
		if (left.data[i] !== right.data[i] || left.data[i + 1] !== right.data[i + 1] || left.data[i + 2] !== right.data[i + 2]) different += 1;
	}
	const pixel = (image: PNG, x: number, y: number) => {
		const offset = (y * image.width + x) * 4;
		return [...image.data.subarray(offset, offset + 3)];
	};
	const markerX = direction === "ltr" ? 2 : left.width - 3;
	return {
		different,
		plainMarker: pixel(left, markerX, Math.floor(left.height / 2)),
		selectedMarker: pixel(right, markerX, Math.floor(right.height / 2)),
	};
};

test("selected shipment cards retain a visible marker in forced colors", async () => {
	const browser = await chromium.launch({ args: ["--disable-gpu"] });
	try {
		const page = await browser.newPage({ viewport: { width: 520, height: 180 }, deviceScaleFactor: 1 });
		const card = (selected: boolean) => `<button class="bp6-button bp6-minimal gx-wb-card gx-lx-card${selected ? " gx-on" : ""}" aria-pressed="${selected}" style="width:232px"><span class="bp6-button-text"><span class="gx-wb-cardicon" style="width:30px;height:30px"></span><span class="gx-wb-card-body"><span class="gx-wb-card-title"><span class="gx-wb-id">#120</span><span class="gx-wb-slash">/</span><span class="gx-wb-name">Backpack</span></span><span class="gx-lx-card-sub">Qty 4, due 20 Jun</span></span><span class="gx-lx-flag">On time</span></span></button>`;
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			for (const direction of ["ltr", "rtl"] as const) {
				await page.setContent(`<!doctype html><html class="bp6-dark" dir="${direction}"><head><style>${(await styles).join("\n")}</style></head><body class="bp6-dark" style="margin:20px;display:flex;gap:16px">${card(false)}${card(true)}</body></html>`);
				await page.mouse.move(500, 170);
				const plain = await page.locator(".gx-lx-card").first().screenshot();
				const selected = await page.locator(".gx-lx-card").last().screenshot();
				const difference = imageDifference(plain, selected, direction);
				expect(difference.different).toBeGreaterThan(50);
				expect(difference.selectedMarker).not.toEqual(difference.plainMarker);
			}
		}
	} finally {
		await browser.close();
	}
});

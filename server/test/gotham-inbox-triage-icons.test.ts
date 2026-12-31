import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keeps detail-bar triage icons vertically aligned across Archive, Move to inbox, Star, Unstar and Mark as unread", async () => {
	const [source, blueprint, inbox] = await Promise.all([
		Bun.file(`${import.meta.dir}/../../web/gotham/inbox.tsx`).text(),
		Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text(),
		Bun.file(`${import.meta.dir}/../../web/gotham/inbox.css`).text(),
	]);
	const labels = ["Archive", "Move to inbox", "Star", "Unstar", "Mark as unread"] as const;
	for (const label of labels) expect(source).toContain(`"${label}"`);
	const buttons = [
		...labels.map((label) => `<button type="button" class="bp6-button bp6-minimal" aria-label="${label}"><span class="bp6-icon"><svg width="12" height="12" viewBox="0 0 16 16"></svg></span></button>`),
		'<span class="gx-ib-spacer"></span>',
		'<button type="button" class="bp6-button bp6-intent-primary"><span class="bp6-icon"><svg width="12" height="12" viewBox="0 0 16 16"></svg></span><span class="bp6-button-text">Open in Workbench</span></button>',
	].join("");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1163, height: 647 }, deviceScaleFactor: 1 });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}\n${inbox}</style></head><body class="bp6-dark"><div class="gx-ib"><header class="gx-ib-detail-bar">${buttons}</header></div></body></html>`);
		for (const label of labels) {
			const button = page.getByRole("button", { name: label, exact: true });
			const box = await button.boundingBox();
			const icon = await button.locator("svg").boundingBox();
			if (!box || !icon) throw new Error(`${label} button and icon must be visible`);
			expect(Math.round(icon.y - box.y)).toBe(3);
			expect(await button.locator("svg").evaluate((element) => getComputedStyle(element).transform)).toBe("matrix(1, 0, 0, 1, 0, -2)");
		}
		const open = page.getByRole("button", { name: "Open in Workbench", exact: true });
		expect(await open.locator("svg").evaluate((element) => getComputedStyle(element).transform)).toBe("none");
	} finally {
		await browser.close();
	}
}, 240_000);

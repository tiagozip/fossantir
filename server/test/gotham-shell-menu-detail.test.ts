import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium, type Page } from "playwright";

const blueprintCss = new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url);
const gothamCss = new URL("../../web/gotham/gotham.css", import.meta.url);
let browser: Browser;
let styles = "";

beforeAll(async () => {
	const [bp, gx] = await Promise.all([Bun.file(blueprintCss).text(), Bun.file(gothamCss).text()]);
	styles = `${bp}\n${gx}`;
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
}, 120_000);

const menuPaint = (page: Page) => page.locator(".gx-launcher-menu .bp6-menu-item").evaluateAll(([idle, active]) => {
	const paint = (item: Element) => {
		const style = getComputedStyle(item);
		const icon = item.querySelector("svg");
		if (!icon) throw new Error("Launcher row must have an icon");
		return { background: style.backgroundColor, outline: style.outlineStyle, text: style.color, icon: getComputedStyle(icon).fill };
	};
	return { idle: paint(idle), active: paint(active) };
});

test("unifies shell popover menu typography, compact row density and mixed icon rendering", async () => {
	const page = await browser.newPage();
	try {
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark">
			<div class="gx-shell bp6-dark">
				<header class="gx-bar">
					<span class="bp6-popover-target bp6-popover-open">
						<button class="bp6-button bp6-minimal gx-bar-seg gx-bar-logo" type="button">Logo</button>
					</span>
				</header>
			</div>
			<div class="bp6-portal">
				<div class="bp6-popover-content">
					<ul class="bp6-menu gx-shell-menu gx-launcher-menu" role="menu">
						<li role="none">
							<a class="bp6-menu-item" role="menuitem" href="/workspace/gaiaHomeApp">
								<span class="bp6-menu-item-icon"><svg class="gx-icon" width="16" height="16"></svg></span>
								<div class="bp6-fill">Gaia</div>
							</a>
						</li>
						<li class="bp6-menu-divider" role="separator"></li>
						<li role="none">
							<a class="bp6-menu-item" role="menuitem" href="/workspace/compass?foundry=1">
								<span class="bp6-menu-item-icon"><span class="bp6-icon"><svg width="16" height="16"></svg></span></span>
								<div class="bp6-fill">Open Foundry</div>
								<span class="bp6-menu-item-label">11/29/2026</span>
							</a>
						</li>
					</ul>
				</div>
			</div>
			<div class="bp6-portal"><div class="bp6-popover-content">
				<ul class="bp6-menu app-menu" role="menu"><li role="none">
					<a class="bp6-menu-item" role="menuitem"><span class="bp6-menu-item-icon"><svg width="16" height="16"></svg></span><div class="bp6-fill">App action</div></a>
				</li></ul>
			</div></div>
		</body></html>`);
		await page.addStyleTag({ content: styles });
		const metrics = await page.evaluate(() => {
			const menu = document.querySelector(".gx-launcher-menu") as HTMLElement;
			const [customItem, stringItem] = [...document.querySelectorAll(".bp6-menu-item")] as HTMLElement[];
			const customSvg = customItem.querySelector("svg") as SVGElement;
			const stringSvg = stringItem.querySelector("svg") as SVGElement;
			const customIconWrap = customItem.querySelector(".bp6-menu-item-icon") as HTMLElement;
			const stringIconWrap = stringItem.querySelector(".bp6-menu-item-icon") as HTMLElement;
			const label = stringItem.querySelector(".bp6-menu-item-label") as HTMLElement;
			return {
				menuFont: getComputedStyle(menu).fontSize,
				menuBg: getComputedStyle(menu).backgroundColor,
				menuBorder: getComputedStyle(menu).borderTopColor,
				menuRadius: getComputedStyle(menu).borderRadius,
				rowHeight: Math.round(customItem.getBoundingClientRect().height),
				rowRadius: getComputedStyle(customItem).borderRadius,
				customSvgSize: `${getComputedStyle(customSvg).width}x${getComputedStyle(customSvg).height}`,
				stringSvgSize: `${getComputedStyle(stringSvg).width}x${getComputedStyle(stringSvg).height}`,
				customIconColor: getComputedStyle(customIconWrap).color,
				stringIconColor: getComputedStyle(stringIconWrap).color,
				labelFont: getComputedStyle(label).fontSize,
				labelColor: getComputedStyle(label).color,
			};
		});
		expect(metrics).toEqual({
			menuFont: "13px",
			menuBg: "rgb(37, 42, 49)",
			menuBorder: "rgb(56, 62, 71)",
			menuRadius: "2px",
			rowHeight: 26,
			rowRadius: "2px",
			customSvgSize: "14pxx14px",
			stringSvgSize: "14pxx14px",
			customIconColor: "rgb(171, 179, 191)",
			stringIconColor: "rgb(171, 179, 191)",
			labelFont: "12px",
			labelColor: "rgb(143, 153, 168)",
		});
		const appMenuStyle = () => page.locator(".app-menu").evaluate((menu) => {
			const item = menu.querySelector(".bp6-menu-item") as HTMLElement;
			return {
				font: getComputedStyle(menu).fontSize,
				background: getComputedStyle(menu).backgroundColor,
				height: item.getBoundingClientRect().height,
				icon: getComputedStyle(item.querySelector("svg") as SVGElement).width,
			};
		});
		const whileShellOpen = await appMenuStyle();
		expect(whileShellOpen).toMatchObject({ font: "14px", icon: "16px" });
		await page.locator(".bp6-popover-target").evaluate((target) => target.classList.remove("bp6-popover-open"));
		expect(await appMenuStyle()).toEqual(whileShellOpen);
		const labeledRow = page.locator(".gx-shell-menu .bp6-menu-item").nth(1);
		await labeledRow.evaluate((item) => item.classList.add("bp6-active"));
		const selected = await labeledRow.evaluate((item) => ({
			row: getComputedStyle(item).color,
			label: getComputedStyle(item.querySelector(".bp6-menu-item-label") as HTMLElement).color,
		}));
		expect(selected.label).toBe(selected.row);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			await page.locator("html").evaluate((root) => root.classList.add("bp6-focus-disabled"));
			await labeledRow.hover();
			await labeledRow.focus();
			const forcedPaint = await menuPaint(page);
			expect(forcedPaint.active.outline).toBe("none");
			expect(forcedPaint.active.background).not.toBe(forcedPaint.idle.background);
			expect(forcedPaint.active.icon).toBe(forcedPaint.active.text);
		}
	} finally {
		await page.close();
	}
});

test("contains the account avatar inside its icon slot without changing adjacent menu icons", async () => {
	const page = await browser.newPage();
	try {
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark">
			<div class="bp6-portal"><div class="bp6-popover-content">
				<ul class="bp6-menu gx-shell-menu gx-account-menu" role="menu">
					<li role="none">
						<a class="bp6-menu-item" role="menuitem" href="/login/account">
							<span class="bp6-menu-item-icon"><span class="gx-avatar" style="width:20px;height:20px;font-size:8px">RW</span></span>
							<div class="bp6-fill">Reviewer</div>
							<span class="bp6-menu-item-label"><span>reviewer</span></span>
						</a>
					</li>
					<li class="bp6-menu-divider" role="separator"></li>
					<li role="none">
						<a class="bp6-menu-item" role="menuitem" href="/workspace/gotham-settings">
							<span class="bp6-menu-item-icon"><svg class="gx-icon" width="16" height="16"></svg></span>
							<div class="bp6-fill">Gotham settings</div>
						</a>
					</li>
				</ul>
			</div></div>
		</body></html>`);
		await page.addStyleTag({ content: styles });
		const account = await page.locator(".gx-account-menu").evaluate((menu) => {
			const [profile, settings] = [...menu.querySelectorAll(".bp6-menu-item")] as HTMLElement[];
			const slot = profile.querySelector(".bp6-menu-item-icon") as HTMLElement;
			const avatar = profile.querySelector(".gx-avatar") as HTMLElement;
			const fill = profile.querySelector(".bp6-fill") as HTMLElement;
			const settingsSlot = settings.querySelector(".bp6-menu-item-icon") as HTMLElement;
			const settingsSvg = settings.querySelector("svg") as SVGElement;
			const slotBox = slot.getBoundingClientRect();
			const avatarBox = avatar.getBoundingClientRect();
			const fillBox = fill.getBoundingClientRect();
			return {
				contained: avatarBox.left >= slotBox.left && avatarBox.right <= slotBox.right && avatarBox.top >= slotBox.top && avatarBox.bottom <= slotBox.bottom,
				gap: Math.round(fillBox.left - avatarBox.right),
				slotSize: `${getComputedStyle(slot).width}x${getComputedStyle(slot).height}`,
				settingsSlot: `${getComputedStyle(settingsSlot).width}x${getComputedStyle(settingsSlot).height}`,
				settingsSvg: `${getComputedStyle(settingsSvg).width}x${getComputedStyle(settingsSvg).height}`,
			};
		});
		expect(account).toEqual({
			contained: true,
			gap: 8,
			slotSize: "20pxx20px",
			settingsSlot: "16pxx18px",
			settingsSvg: "14pxx14px",
		});
	} finally {
		await page.close();
	}
});

test("aligns folder breadcrumb overflow menus with shell menu typography, row density and icons", async () => {
	const page = await browser.newPage();
	try {
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark">
			<div class="bp6-portal"><div class="bp6-popover gx-file-crumb-menu"><div class="bp6-popover-content">
				<ul class="bp6-menu" role="menu">
					<li role="none">
						<a class="bp6-menu-item" role="menuitem" href="/workspace/compass/view/folder-1?foundry=1">
							<span class="bp6-menu-item-icon"><span class="bp6-icon"><svg width="16" height="16"></svg></span></span>
							<div class="bp6-fill">Regional analysis</div>
						</a>
					</li>
				</ul>
			</div></div></div>
		</body></html>`);
		await page.addStyleTag({ content: styles });
		const crumb = await page.locator(".gx-file-crumb-menu .bp6-menu").evaluate((menu) => {
			const item = menu.querySelector(".bp6-menu-item") as HTMLElement;
			const iconWrap = item.querySelector(".bp6-menu-item-icon") as HTMLElement;
			const svg = item.querySelector("svg") as SVGElement;
			return {
				font: getComputedStyle(menu).fontSize,
				bg: getComputedStyle(menu).backgroundColor,
				border: getComputedStyle(menu).borderTopColor,
				menuRadius: getComputedStyle(menu).borderRadius,
				rowHeight: Math.round(item.getBoundingClientRect().height),
				rowRadius: getComputedStyle(item).borderRadius,
				iconColor: getComputedStyle(iconWrap).color,
				iconSize: `${getComputedStyle(svg).width}x${getComputedStyle(svg).height}`,
			};
		});
		expect(crumb).toEqual({
			font: "13px",
			bg: "rgb(37, 42, 49)",
			border: "rgb(56, 62, 71)",
			menuRadius: "2px",
			rowHeight: 26,
			rowRadius: "2px",
			iconColor: "rgb(171, 179, 191)",
			iconSize: "14pxx14px",
		});
	} finally {
		await page.close();
	}
});

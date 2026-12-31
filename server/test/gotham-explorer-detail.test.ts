import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Browser } from "playwright-core";
import { propertyIcon } from "../../web/gotham/explorer-icons";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let cookie = "";

test("uses property-kind glyphs instead of object icons", () => {
	for (const kind of ["integer", "long", "float", "double", "decimal", "number"]) expect(propertyIcon(kind)).toBe("numerical");
	expect(propertyIcon("boolean")).toBe("tick-circle");
	expect(propertyIcon("date")).toBe("calendar");
	expect(propertyIcon("timestamp")).toBe("time");
	expect(propertyIcon("geoPoint")).toBe("geolocation");
	expect(propertyIcon("array")).toBe("numbered-list");
	expect(propertyIcon("string")).toBe("font");
	expect(propertyIcon("unknown")).toBe("font");
});

beforeAll(async () => {
	server = await startServer("fossantir_test_explorer_detail", {
		FOSSANTIR_PRODUCT: "gotham",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "explorer-detail-test-pass",
	});
	cookie = (await login(server.origin, "admin", "explorer-detail-test-pass")).cookie;
	const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

test("renders one label border and keeps the section rule in the results column", async () => {
	const page = await browser.newPage({ viewport: { width: 1920, height: 1017 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		for (const query of ["", "?q=London"]) {
			await page.goto(`${server.origin}/workspace/objectExplorer${query}`);
			const divider = page.locator(".gx-oe-divider").first();
			const styles = await divider.evaluate((el) => ({
				generatedRule: getComputedStyle(el, "::before").content,
				labelBorders: Array.from(el.querySelectorAll(".bp6-tag, .bp6-tag span"), (label) => getComputedStyle(label).borderTopWidth),
				rules: el.querySelectorAll(".bp6-divider").length,
			}));
			expect(styles.generatedRule).toBe("none");
			expect(styles.labelBorders).toEqual(["1px", "0px"]);
			expect(styles.rules).toBe(2);
		}
	} finally {
		await page.close();
	}
});

test("keeps long search titles and matched properties inside their result row", async () => {
	const page = await browser.newPage({ viewport: { width: 720, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.route("**/api/v2/ontologies/fossantir/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			const data = path.endsWith("/objectTypes")
				? [{ apiName: "records", displayName: "Record", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } }, description: { dataType: { type: "string" } } } }]
				: [{ __apiName: "records", __primaryKey: "long-record", name: `London ${"Long title ".repeat(20)}`, description: `London ${"unbrokenpropertyvalue".repeat(20)}` }];
			await route.fulfill({ json: { data, totalCount: "1" } });
		});
		await page.goto(`${server.origin}/workspace/objectExplorer?q=London`);
		const hit = page.locator(".gx-oe-hit").first();
		await hit.waitFor();
		const sizes = await hit.evaluate((el) => {
			const title = el.querySelector(".gx-oe-hit-title");
			const props = el.querySelector(".gx-oe-hit-props");
			if (!title || !props) throw new Error("Missing search result text");
			const row = el.getBoundingClientRect();
			const text = props.getBoundingClientRect();
			return { rowWidth: el.clientWidth, scrollWidth: el.scrollWidth, titleOverflow: getComputedStyle(title).textOverflow, right: text.right, rowRight: row.right, propertyHeight: text.height, lineHeight: Number.parseFloat(getComputedStyle(props).lineHeight) };
		});
		expect(sizes.scrollWidth).toBeLessThanOrEqual(sizes.rowWidth);
		expect(sizes.titleOverflow).toBe("ellipsis");
		expect(sizes.right).toBeLessThanOrEqual(sizes.rowRight);
		expect(sizes.propertyHeight).toBeGreaterThan(sizes.lineHeight);
		await hit.click();
		await page.waitForURL("**/workspace/dossier?object=records/long-record");
	} finally {
		await page.close();
	}
});

test("renders filter path steps as compact separated rows", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		const path = encodeURIComponent(JSON.stringify([{ kind: "values", key: "nationality", values: ["Norway"] }]));
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people&path=${path}`);
		const step = page.locator(".gx-xp-step").first();
		await step.waitFor();
		const source = await page.locator(".gx-xp-source").boundingBox();
		const heading = await page.locator(".gx-xp > .gx-section-title").first().boundingBox();
		if (!source || !heading) throw new Error("Missing filter path heading");
		expect(source.y + source.height).toBeLessThanOrEqual(heading.y);
		const styles = await step.evaluate((el) => {
			const style = getComputedStyle(el);
			const button = el.querySelector("button");
			if (!button) throw new Error("Missing remove button");
			return { margin: style.margin, top: style.borderTopWidth, bottom: style.borderBottomWidth, radius: style.borderRadius, fontSize: style.fontSize, lineHeight: style.lineHeight, buttonWidth: getComputedStyle(button).width };
		});
		expect(styles).toEqual({ margin: "0px", top: "0px", bottom: "1px", radius: "0px", fontSize: "10px", lineHeight: "12px", buttonWidth: "20px" });
		expect(await step.locator(".gx-xp-step-text").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(171, 179, 191)");
		await step.getByText("8 > 2", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Remove step 1" }).click();
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("keeps exploration property headings compact and list rows square", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		for (const selector of [".gx-property-types > summary", ".gx-property-filters > summary"]) {
			const disclosure = page.locator(selector);
			if (await disclosure.count()) await disclosure.click();
		}
		const heading = await page.locator(".gx-facet .gx-section-title").first().evaluate((el) => {
			const styles = getComputedStyle(el);
			return [styles.minHeight, styles.fontSize, styles.backgroundColor, styles.textTransform];
		});
		expect(heading).toEqual(["24px", "11px", "rgb(37, 42, 49)", "uppercase"]);
		for (const selector of [".gx-type-row", ".gx-facet .gx-hist-row"]) {
			expect(await page.locator(selector).first().evaluate((el) => getComputedStyle(el).borderRadius)).toBe("0px");
		}
	} finally {
		await page.close();
	}
});

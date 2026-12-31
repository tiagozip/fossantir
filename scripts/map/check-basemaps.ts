import { expect } from "../playwright-expect.ts";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

const origin = "http://localhost:5560";
const output = "/tmp/fossantir-basemaps";
const errors: string[] = [];
const tiles: { url: string; status: number }[] = [];
await mkdir(output, { recursive: true });

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.url().includes("tiles.maps.eox.at") || response.url().includes("tiles.openfreemap.org")) {
      tiles.push({ url: response.url(), status: response.status() });
    }
  });
  await page.route("**/*.palantirfoundry.com/**", (route) => route.abort());
  await page.goto(`${origin}/workspace/map`);
  const trigger = page.getByRole("button", { name: "Choose basemap", exact: true });
  await expect(trigger).toBeVisible({ timeout: 60000 });
  await page.waitForTimeout(5000);
  const hashes: Record<string, string> = {};
  for (const name of ["Streets", "Dark", "Satellite", "Streets and Satellite"]) {
    console.log(`checking ${name}`);
    await trigger.click();
    const option = page.getByRole("menuitem", { name, exact: true });
    await expect(option).toBeVisible();
    if (name === "Streets") {
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${output}/picker.png` });
    }
    const [saved] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/config/user/basemap") && response.request().method() === "PUT"),
      option.click(),
    ]);
    if (saved.status() !== 204) throw new Error(`basemap save returned ${saved.status()}`);
    await expect(trigger).toHaveText(name);
    await expect(option).not.toBeVisible();
    await page.waitForTimeout(6000);
    const screenshot = await page.screenshot({ path: `${output}/${name.toLowerCase().replaceAll(" ", "-")}.png` });
    hashes[name] = createHash("sha256").update(screenshot).digest("hex");
  }
  await page.reload();
  await expect(trigger).toHaveText("Streets and Satellite", { timeout: 60000 });
  await page.waitForTimeout(4000);
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Dark", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem", { name: "Dark", exact: true })).not.toBeVisible();
  const fresh = await browser.newPage();
  await fresh.goto(`${origin}/workspace/map`);
  await expect(fresh.getByRole("button", { name: "Choose basemap", exact: true })).toHaveText("Streets and Satellite", { timeout: 60000 });
  await fresh.close();
  if (new Set(Object.values(hashes)).size !== 4) throw new Error("basemap screenshots are not distinct");
  if (!tiles.some((tile) => tile.url.includes("tiles.maps.eox.at") && tile.status === 200)) throw new Error("no eox tiles loaded");
  if (!tiles.some((tile) => tile.url.includes("tiles.openfreemap.org") && tile.status === 200)) throw new Error("no openfreemap tiles loaded");
  await writeFile(`${output}/results.json`, JSON.stringify({ errors, tiles, screenshots: hashes }, null, 2));
  if (errors.length) throw new Error(JSON.stringify(errors));
  console.log("four basemaps, preference reload, fresh context and keyboard checks passed");
} finally {
  await browser.close();
}

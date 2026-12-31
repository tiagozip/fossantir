import { expect } from "../playwright-expect.ts";
import { capToken } from "../cap-token.cjs";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
import { mkdir } from "node:fs/promises";

const origin = process.env.ORIGIN ?? "http://localhost:6308";
const password = process.env.FOSSANTIR_PASSWORD;
if (!password) throw new Error("FOSSANTIR_PASSWORD is not set");
const output = process.argv[2];
if (!output) throw new Error("usage: bun scripts/map/save-airport-map.ts <output dir>");
await mkdir(output, { recursive: true });
const saved: string[] = [];

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on("response", (response) => {
    if (response.url().includes("/map-v2") && ["POST", "PUT"].includes(response.request().method())) saved.push(response.url());
  });
  await page.route("**/*.palantirfoundry.com/**", (route) => route.abort());
  const login = await page.request.post(`${origin}/login/password`, { headers: { origin }, data: { capToken: await capToken(origin), username: "admin", password } });
  if (!login.ok()) throw new Error(`login failed with ${login.status()}`);
  await page.goto(`${origin}/workspace/map`);
  const add = page.getByRole("button", { name: "Add to map" });
  await expect(add.first()).toBeVisible({ timeout: 90000 });
  await page.waitForTimeout(4000);
  await add.first().click();
  await page.waitForTimeout(2000);
  await page.getByText("Airport", { exact: true }).first().click();
  await page.waitForTimeout(2000);
  await page.getByRole("button", { name: "Add all" }).first().click();
  await page.waitForTimeout(4000);
  await page.getByRole("button", { name: "Save as" }).first().click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${output}/save.png` });
  await page.keyboard.press("Control+A");
  await page.keyboard.type("Airport tiles map");
  await page.getByText("Demo Project").first().click();
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${output}/saved.png` });
  console.log(JSON.stringify({ url: page.url(), saved }));
} finally {
  await browser.close();
}

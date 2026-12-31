import { expect } from "../playwright-expect.ts";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
import { mkdir } from "node:fs/promises";

const origin = "http://localhost:5447";
const name = `Orders review ${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
const output = "/tmp/contour-app";
await mkdir(output, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
try {
  page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
  page.on("console", (message) => {
    if (message.type() === "error") console.log("CONSOLE", message.text().slice(0, 500));
  });
  await page.goto(`${origin}/workspace/contour-app`);
  await page.getByText("Favorites", { exact: true }).click();
  await expect(page.getByText("You have no favorites", { exact: true })).toBeVisible();
  await page.getByText("Recents", { exact: true }).click();
  await page.getByText("New analysis", { exact: true }).click();
  await page.getByPlaceholder("Enter a name…").fill(name);
  await page.waitForTimeout(1000);
  if (!(await page.getByRole("button", { name: "Save", exact: true }).isEnabled())) {
    await page.getByText("Demo Project", { exact: true }).dblclick();
  }
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Select dataset", exact: true }).waitFor();
  await expect(page.getByText("Editing mode", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByText("Document settings", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Parameters", exact: true }).click();
  await page.getByRole("button", { name: "Create parameter", exact: true }).click();
  await page.getByPlaceholder("Name", { exact: true }).fill("status");
  await page.getByPlaceholder("Enter value…").fill("shipped");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.waitForTimeout(600);
  const analysisRid = (page.url().split("/").at(-1) ?? "").split("?")[0];
  const stored = await (await page.request.get(`${origin}/contour/api/analyses/${analysisRid}`)).json();
  if (stored.parameters[0].name !== "status") throw new Error("parameter was not stored");
  await page.reload();
  await page.getByRole("button", { name: "Parameters", exact: true }).click();
  await page.waitForTimeout(600);
  console.log("PARAMETERS", await page.locator("body").innerText());
  await page.getByRole("button", { name: "Dashboard preview", exact: true }).click();
  await expect(page.getByText("Build your dashboard", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Dashboard preview", exact: true }).click();
  await page.getByRole("button", { name: "Select dataset", exact: true }).click();
  await page.getByPlaceholder("Search files…").fill("orders");
  await page.getByText("orders", { exact: true }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByText("Show data", { exact: true }).waitFor();
  await page.getByText("Show data", { exact: true }).click();
  await expect(page.locator("body")).toContainText("24 rows");
  await expect(page.locator("body")).toContainText("7 columns");
  await expect(page.getByText("delivered", { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: `${output}/orders.png` });
  console.log("VERIFIED", page.url());
} finally {
  await page.screenshot({ path: `${output}/last-screen.png` });
  await browser.close();
}

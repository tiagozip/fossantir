const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
import { mkdir } from "node:fs/promises";

const output = "/tmp/fossantir-functions";
await mkdir(output, { recursive: true });

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  await page.route("**/*", (route) => (route.request().url().startsWith("http://localhost:5454/") ? route.continue() : route.abort()));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const base = "http://localhost:5454/workspace/functions";
  const rid = "ri.function-registry.main.function.sum-order-amounts";
  await page.goto(base);
  await page.getByRole("link", { name: "Home", exact: true }).first().waitFor();
  await page.screenshot({ path: `${output}/root.png` });
  await page.goto(`${base}/${rid}`);
  for (const version of ["1.1.0", "1.0.0"]) {
    await page.getByRole("link", { name: `${version} Published` }).click();
    await page.getByRole("button", { name: "Copy function spec", exact: true }).click();
    const spec = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    if (spec.rid !== rid || spec.version !== version) throw new Error(`unexpected spec for ${version}`);
    await page.screenshot({ path: `${output}/${version}.png` });
    console.log(`Verified version ${version} and copied spec`);
  }
  await page.reload();
  await page.getByRole("button", { name: "Copy function spec", exact: true }).waitFor();
  await page.goto(`${base}/playground`);
  await page.getByText("Playground not enabled", { exact: true }).waitFor();
  await page.screenshot({ path: `${output}/playground.png` });
  if (errors.length) throw new Error(JSON.stringify(errors));
  console.log("Verified detail reload and disabled playground; no page errors");
} finally {
  await browser.close();
}
